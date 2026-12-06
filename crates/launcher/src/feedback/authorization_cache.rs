use super::panel::{Authorization, now_seconds};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    fs::{File, OpenOptions},
    io,
    path::PathBuf,
    ptr,
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

fn path() -> io::Result<PathBuf> {
    let root = workspace_service::application_paths::data_root()?;
    workspace_service::application_paths::validate_directory_path(&root)?;
    Ok(root.join("feedback-authorization.json"))
}

fn crypt(bytes: &mut [u8], encrypt: bool) -> io::Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // DPAPI allocates the output on success. Free it with LocalFree.
    unsafe {
        let success = if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if success == 0 {
            return Err(io::Error::last_os_error());
        }
        let result = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let owned = result.to_vec();
        result.fill(0);
        LocalFree(output.pbData.cast());
        Ok(owned)
    }
}

pub(super) enum Cached {
    Authorization(Authorization),
    PublicReceipt,
}

pub(super) fn load(client_id: &str, repository_id: &str) -> io::Result<Option<Cached>> {
    let value = match crate::renderer_storage::read_json(&path()?, 16 * 1024) {
        Ok(value) => value,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    decode(&value, client_id, repository_id)
}

fn decode(value: &Value, client_id: &str, repository_id: &str) -> io::Result<Option<Cached>> {
    if value["schema"] != 1 || value["clientId"] != client_id {
        return Ok(None);
    }
    if let Some(repository) = value["publicReceiptRepository"].as_str() {
        return Ok(
            (repository == repository_id && value.get("protected").is_none())
                .then_some(Cached::PublicReceipt),
        );
    }
    let mut encrypted = STANDARD
        .decode(value["protected"].as_str().unwrap_or(""))
        .map_err(io::Error::other)?;
    let mut decoded = crypt(&mut encrypted, false)?;
    let result = serde_json::from_slice::<Authorization>(&decoded);
    decoded.fill(0);
    Ok(Some(Cached::Authorization(result?)))
}

fn encode(client_id: &str, auth: &Authorization) -> io::Result<Value> {
    let mut decoded = serde_json::to_vec(auth)?;
    let result = crypt(&mut decoded, true);
    decoded.fill(0);
    Ok(json!({"schema": 1, "clientId": client_id, "protected": STANDARD.encode(result?)}))
}

fn write(record: &Value) -> io::Result<()> {
    let path = path()?;
    std::fs::create_dir_all(path.parent().expect("feedback data root"))?;
    crate::renderer_storage::atomic(&path, record)
}

pub(super) fn save(client_id: &str, auth: &Authorization) -> io::Result<()> {
    write(&encode(client_id, auth)?)
}

pub(super) fn save_public_receipt(client_id: &str, repository_id: &str) -> io::Result<()> {
    write(&json!({"schema": 1, "clientId": client_id, "publicReceiptRepository": repository_id}))
}

// GitHub refresh tokens rotate on use. Serialize refresh and cache writes
// across both ordinary feedback sessions and a concurrent core upgrade.
pub(super) async fn lock() -> io::Result<File> {
    tokio::task::spawn_blocking(|| {
        let lock = path()?.with_extension("lock");
        std::fs::create_dir_all(lock.parent().expect("feedback data root"))?;
        match crate::renderer_storage::regular(&lock) {
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(lock)?;
        file.lock()?;
        Ok(file)
    })
    .await
    .map_err(io::Error::other)?
}

pub(super) fn expire(client_id: &str, repository_id: &str, expected: &str) -> io::Result<()> {
    if let Some(Cached::Authorization(mut auth)) = load(client_id, repository_id)?
        && auth.access_token == expected
        && auth.usable_at(now_seconds())
    {
        auth.expire_access_token();
        save(client_id, &auth)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_roundtrips_under_windows_protection_and_is_client_scoped() {
        let auth: Authorization = serde_json::from_value(json!({
            "access_token": "synthetic-access-token",
            "refresh_token": "synthetic-refresh-token",
            "expires_at": now_seconds() - 10,
        }))
        .unwrap();
        let record = encode("feedback-app", &auth).unwrap();
        assert!(!record.to_string().contains("synthetic"));
        assert!(decode(&record, "another-app", "123").unwrap().is_none());
        let Some(Cached::Authorization(loaded)) = decode(&record, "feedback-app", "123").unwrap()
        else {
            panic!("encrypted authorization should survive access-token expiry");
        };
        assert_eq!(loaded.access_token, auth.access_token);
        assert_eq!(loaded.refresh_token, auth.refresh_token);
        assert!(!loaded.usable_at(now_seconds()));
    }

    #[test]
    fn public_receipt_is_scoped_to_the_app_and_repository() {
        let record =
            json!({"schema": 1, "clientId": "feedback-app", "publicReceiptRepository": "123"});
        assert!(matches!(
            decode(&record, "feedback-app", "123").unwrap(),
            Some(Cached::PublicReceipt)
        ));
        assert!(decode(&record, "other-app", "123").unwrap().is_none());
        assert!(decode(&record, "feedback-app", "456").unwrap().is_none());
    }
}
