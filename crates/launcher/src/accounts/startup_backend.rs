//! Launch-owned transport for native hosts without a Node inspector.
//! This process is the official CLI's stdio parent, not another executor.
use super::{AccountError, Result, relay, startup};
use serde_json::{Value, json};
use std::{process::Stdio, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};

pub(crate) const ENV: &str = "CODE_CODEX_STARTUP_BACKEND";
fn failure(stage: &str) -> AccountError {
    AccountError::new(
        "ACCOUNT_STARTUP_ROUTE",
        format!("Startup transport unavailable. stage={stage}; no request was replayed."),
    )
}
fn parent_pid() -> u32 {
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
            System::Diagnostics::ToolHelp::*,
        };
        unsafe {
            let h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if h == INVALID_HANDLE_VALUE {
                return 0;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of_val(&e) as u32;
            let mut next = Process32FirstW(h, &mut e);
            let mut parent = 0;
            while next != 0 {
                if e.th32ProcessID == std::process::id() {
                    parent = e.th32ParentProcessID;
                    break;
                }
                next = Process32NextW(h, &mut e);
            }
            CloseHandle(h);
            parent
        }
    }
    #[cfg(not(windows))]
    {
        0
    }
}

// The desktop's primary app-server is the only process that owns the fixed
// startup listener. Node helpers inherit the same environment and CLI path,
// but their app-server instances must remain ordinary official stdio clients.
fn is_official_parent(parent: u32, expected: Option<&str>) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStringExt;
        use windows_sys::Win32::{
            Foundation::CloseHandle,
            System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        };
        let Some(expected) = expected else { return false };
        if parent == 0 { return false }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, parent);
            if handle.is_null() { return false }
            let mut image = vec![0u16; 32768];
            let mut length = image.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, image.as_mut_ptr(), &mut length) != 0;
            CloseHandle(handle);
            ok && std::path::Path::new(&std::ffi::OsString::from_wide(&image[..length as usize]))
                .to_string_lossy().eq_ignore_ascii_case(expected)
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (parent, expected);
        true
    }
}

/// Called before Clap/logging; stdout remains exclusively official JSONL.
pub(crate) async fn run(raw: std::ffi::OsString) -> Result<u8> {
    let mut p: Value = serde_json::from_str(&raw.to_string_lossy())
        .map_err(|_| failure("launch-configuration"))?;
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let server = args.iter().any(|a| a == "app-server");
    let official = parent_pid();
    let serving = server && !args.iter().any(|a| a == "--print-startup-config")
        && is_official_parent(official, p["officialImage"].as_str());
    let mut command = tokio::process::Command::new(
        p["backend"]
            .as_str()
            .ok_or_else(|| failure("backend-path"))?,
    );
    if uses_primary_store(&args) {
        let store = super::credentials::official_home().ok()
            .as_deref().and_then(super::credentials::primary_launch_store);
        if let Some(override_arg) = primary_store_override(&args, store) {
            command.args(["-c", &override_arg]);
        }
    }
    if server {
        command.args(native_server_overrides());
    }
    command
        .args(args)
        .env_remove(ENV)
        .env_remove("CODEX_CLI_PATH")
        .env("CODEX_APP_RUNTIME_CLI_PATH", p["backend"].as_str().unwrap())
        .stderr(Stdio::inherit())
        .kill_on_drop(true);
    if serving {
        match browser_mcp_launch_args(&p).await {
            Ok(args) => {
                eprintln!("CC_BROWSER_MCP_CWD applied");
                command.args(args);
            }
            Err(reason) => eprintln!("CC_BROWSER_MCP_CWD skipped reason={reason}"),
        }
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    if !serving {
        // The desktop closes the executor's stdin to request shutdown.
        // Inherit the handles so the host observes EOF and exit directly.
        let mut child = command
            .stdin(Stdio::inherit())
            .stdout(Stdio::inherit())
            .spawn().map_err(|_| failure("backend-spawn"))?;
        let exit = child.wait().await.map_err(|_| failure("backend-exit"))?;
        return Ok(exit.code().unwrap_or(1).clamp(0, 255) as u8);
    }
    let listener = TcpListener::bind((
        std::net::Ipv4Addr::LOCALHOST,
        p["port"].as_u64().unwrap() as u16,
    ))
    .await
    .map_err(|_| failure("bind"))?;
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped())
        .spawn().map_err(|_| failure("backend-spawn"))?;
    let transport=super::primary_transport::Transport::new(child.stdin.take().unwrap(),p["backend"].as_str().map(std::path::PathBuf::from));
    {
        p["backendSource"] = p["backend"].clone();
        p["brokerPid"] = json!(std::process::id());
        if official == 0 {
            return Err(failure("launch-parent"));
        }
        p["transport"] = json!("primary-control");
        startup::save_descriptor(&p, official)?;
        let p = Arc::new(p);
        let transport = transport.clone();
        tokio::spawn(async move {
            while let Ok((stream, address)) = listener.accept().await {
                if !address.ip().is_loopback() {
                    continue;
                }
                let p = p.clone();
                let transport = transport.clone();
                tokio::spawn(async move {
                    let _ = serve(stream, &p, official, transport).await;
                });
            }
        });
    }
    let mut output = child.stdout.take().unwrap();
    let input_transport=transport.clone();
    let stdin = tokio::spawn(async move {
        let mut input=BufReader::new(tokio::io::stdin());let mut line=Vec::new();
        loop {line.clear();if input.read_until(b'\n',&mut line).await.unwrap_or(0)==0{break}if input_transport.forward(&line).await.is_err(){break}line.fill(0);}
    });
    let stdout = tokio::spawn(async move {
        let mut target=tokio::io::stdout();
        let mut bytes=vec![0u8;64*1024];let mut line=Vec::new();let mut passthrough=false;
        loop {
            let n=output.read(&mut bytes).await.map_err(|_|failure("backend-read"))?;if n==0{break}
            for segment in bytes[..n].split_inclusive(|b|*b==b'\n') {
                if !passthrough&&line.len()+segment.len()>1024*1024 {target.write_all(&line).await.map_err(|_|failure("backend-forward"))?;line.clear();passthrough=true;}
                if passthrough {target.write_all(segment).await.map_err(|_|failure("backend-forward"))?;} else {line.extend_from_slice(segment);}
                if segment.last()==Some(&b'\n') {
                    if !passthrough {
                        let consumed=if let Ok(v)=serde_json::from_slice::<Value>(&line){
                            transport.consume(&v)
                        }else{false};
                        if !consumed{target.write_all(&line).await.map_err(|_|failure("backend-forward"))?;}
                    }
                    line.fill(0);line.clear();passthrough=false;
                }
            }
            target.flush().await.map_err(|_|failure("backend-flush"))?;
        }
        if !line.is_empty(){target.write_all(&line).await.map_err(|_|failure("backend-forward"))?;target.flush().await.map_err(|_|failure("backend-flush"))?;}
        Ok::<_,AccountError>(())
    });
    let exit = child.wait().await.map_err(|_| failure("backend-exit"))?;
    stdin.abort();
    stdout.await.map_err(|_| failure("backend-output"))??;
    Ok(exit.code().unwrap_or(1).clamp(0, 255) as u8)
}

// The official desktop adds these app-server arguments when it launches its
// bundled CLI. A CODEX_CLI_PATH override skips that branch, so preserve the
// same MCP working directories when forwarding the primary app-server.
async fn browser_mcp_launch_args(parameters: &Value) -> std::result::Result<Vec<std::ffi::OsString>, &'static str> {
    let backend = parameters["backend"].as_str().ok_or("backend-field")?;
    let backend = std::path::Path::new(backend);
    if !backend.is_absolute() || !backend.is_file() { return Err("backend-path") }
    let home = super::credentials::official_home().map_err(|_| "profile-home")?;
    let config = home.join("config.toml");
    let meta = config.symlink_metadata().map_err(|_| "profile-config-missing")?;
    if !meta.file_type().is_file() || meta.len() > 1024 * 1024 { return Err("profile-config-invalid") }
    let source = std::fs::read_to_string(config).map_err(|_| "profile-config-read")?;
    let value: toml::Value = toml::from_str(&source).map_err(|_| "profile-config-parse")?;
    let node_repl = value.get("mcp_servers")
        .and_then(|v| v.get("node_repl"))
        .and_then(|v| v.get("command"))
        .and_then(toml::Value::as_str)
        .map(std::path::Path::new)
        .filter(|p| p.is_absolute() && p.is_file()).ok_or("node-repl-path")?;
    let mut args: Vec<std::ffi::OsString> = vec![
        "--plugin-mcp-launch-cwd".into(),
        "unified-computer-use@openai-bundled".into(),
        "cua_repl".into(),
        home.as_os_str().to_owned(),
    ];
    for server in ["node_repl", "artifact_session"] {
        args.push("--mcp-launch-cwd".into());
        args.push(server.into());
        args.push(node_repl.as_os_str().to_owned());
        args.push(home.as_os_str().to_owned());
    }
    let mut probe = tokio::process::Command::new(backend);
    probe.arg("app-server")
        .args(&args)
        .arg("--help")
        .env_remove(ENV)
        .env_remove("CODEX_CLI_PATH")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    probe.creation_flags(0x08000000);
    match tokio::time::timeout(Duration::from_secs(3), probe.output()).await {
        Ok(Ok(result)) if result.status.success() => Ok(args),
        Ok(_) => Err("unsupported-cli"),
        Err(_) => Err("cli-probe-timeout"),
    }
}

// The desktop launches exec-server separately from its chat app-server.
fn uses_primary_store(args: &[std::ffi::OsString]) -> bool {
    args.iter().any(|arg| arg == "app-server" || arg == "exec-server")
}

fn primary_store_override(args: &[std::ffi::OsString], store: Option<&str>) -> Option<String> {
    let explicit = args.iter().filter_map(|arg| arg.to_str()).any(|arg| {
        let value = arg.strip_prefix("--config=").or_else(|| arg.strip_prefix("-c")).unwrap_or(arg);
        value.split_once('=').is_some_and(|(key, _)| key.trim() == "cli_auth_credentials_store")
    });
    store.filter(|_| !explicit).map(|store| format!("cli_auth_credentials_store={}", json!(store)))
}

pub(crate) fn primary_store_contract_ok() -> bool {
    let args = |parts: &[&str]| parts.iter().map(std::ffi::OsString::from).collect::<Vec<_>>();
    let app = args(&["app-server"]);
    let local_work = args(&["-c", "forced_login_method=chatgpt", "exec-server", "--remote", "fixture"]);
    let explicit = args(&["exec-server", "--config=cli_auth_credentials_store=auto"]);
    uses_primary_store(&app)
        && uses_primary_store(&local_work)
        && !uses_primary_store(&args(&["login", "status"]))
        && primary_store_override(&app, Some("file")).as_deref() == Some(r#"cli_auth_credentials_store="file""#)
        && primary_store_override(&local_work, Some("keyring")).as_deref() == Some(r#"cli_auth_credentials_store="keyring""#)
        && primary_store_override(&local_work, None).is_none()
        && primary_store_override(&explicit, Some("file")).is_none()
}

// Keep the official provider, base URLs, proxy and compression defaults.
pub(crate) fn native_server_overrides() -> [&'static str; 2] {
    ["-c", "thread_unload_delay_secs=0"]
}

async fn serve(
    stream: TcpStream,
    p: &Value,
    official: u32,
    transport: Arc<super::primary_transport::Transport>,
) -> Result<()> {
    let mut io = BufReader::new(stream);
    let raw = relay::read_header(&mut io).await?;
    let request = relay::parse_header_paths(
        &raw,
        &format!("localhost:{}", p["port"]),
        p["key"].as_str().unwrap(),
        &["/control"],
    )?;
    if request.websocket
        || request.headers.get("x-code-codex-control").and_then(|v| v.to_str().ok())
            != p["control"].as_str()
        || request.length > 16384
    {
        return relay::reject(
            &mut io,
            403,
            "ACCOUNT_STARTUP_CONTROL: Control authentication failed.",
        ).await;
    }
    let mut body = vec![0; request.length];
    io.read_exact(&mut body).await.map_err(|_| failure("control-read"))?;
    let reply = match serde_json::from_slice::<Value>(&body) {
        Ok(value) if value["action"] == "primary-switch" => transport.switch(&value).await,
        Ok(value) if value["action"] == "status" => Ok(json!({
            "schema": 1,
            "pid": official,
            "rendererPort": p["rendererPort"],
            "ready": true,
            "spawns": 1,
            "primarySwitch": 2,
            "primaryStageReuse": true
        })),
        _ => Err(failure("control-action")),
    };
    match reply {
        Ok(value) => {
            let body = value.to_string();
            io.write_all(format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ).as_bytes()).await.map_err(|_| failure("control-reply"))
        }
        Err(error) => relay::reject(&mut io, 409, &error.message).await,
    }
}
