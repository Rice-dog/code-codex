use cdp_client::BridgeError;
use rand::{RngCore, rngs::OsRng};
use reqwest::{Client, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::{sync::Mutex as AsyncMutex, time::Instant};
use tokio_util::sync::CancellationToken;

use super::authorization_cache::{self, Cached};
use super::{issue_url, open_browser, public_version, windows_version};

const CLIENT_ID: &str = "Iv23li2jZCkDP6ZEiYim";
const REPO_ID: &str = "1315816980";
const DEVICE_PAGE: &str = "https://github.com/login/device";
const DEVICE_API: &str = "https://github.com/login/device/code";
const TOKEN_API: &str = "https://github.com/login/oauth/access_token";
const ISSUE_API: &str = "https://api.github.com/repos/Rice-dog/code-codex/issues";
const RECEIPT_INTERVAL: Duration = Duration::from_secs(12);

#[derive(Default)]
pub(crate) struct FeedbackPanel(Mutex<Option<Arc<Flow>>>);

struct Flow {
    session: String,
    reference: String,
    codex_version: String,
    cancelled: CancellationToken,
    phase: AsyncMutex<Phase>,
}

enum Phase {
    Opening,
    Authorize(Grant),
    Submit(Receipt),
}

#[derive(Deserialize)]
struct Device {
    device_code: String,
    user_code: String,
    expires_in: u64,
    interval: u64,
}

struct Grant {
    device: Device,
    expires: Instant,
    next: Instant,
    interval: Duration,
}

struct Receipt {
    authorization: Option<Authorization>,
    etag: Option<header::HeaderValue>,
    next: Instant,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Authorization {
    pub(super) access_token: String,
    pub(super) refresh_token: Option<String>,
    expires_at: Option<u64>,
    refresh_expires_at: Option<u64>,
}

impl Authorization {
    pub(super) fn usable_at(&self, now: u64) -> bool {
        !self.access_token.is_empty()
            && self.access_token.len() <= 1024
            && self
                .access_token
                .bytes()
                .all(|byte| byte.is_ascii_graphic())
            && self.expires_at.is_none_or(|expiry| expiry > now)
    }

    fn from_response(value: &Value) -> Option<Self> {
        let now = now_seconds();
        let authorization = Self {
            access_token: value["access_token"].as_str()?.to_owned(),
            refresh_token: value["refresh_token"].as_str().map(str::to_owned),
            expires_at: number(&value["expires_in"]).and_then(|seconds| now.checked_add(seconds)),
            refresh_expires_at: number(&value["refresh_token_expires_in"])
                .and_then(|seconds| now.checked_add(seconds)),
        };
        authorization.usable_at(now).then_some(authorization)
    }

    fn refresh_at(&self, now: u64) -> Option<&str> {
        self.refresh_token.as_deref().filter(|token| {
            !token.is_empty() && self.refresh_expires_at.is_none_or(|expiry| expiry > now)
        })
    }

    pub(super) fn expire_access_token(&mut self) {
        self.expires_at = Some(0);
    }
}

pub(super) fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn number(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

fn failed(stage: &'static str, status: Option<StatusCode>, reason: Option<&str>) -> BridgeError {
    crate::runtime_log::record(
        "feedback",
        stage,
        "failed",
        json!({
            "code": "FEEDBACK_GITHUB", "httpStatus": status.map(|s| s.as_u16()),
            "oauthResult": reason.filter(|name| name.len() <= 64 && name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')),
        }),
    );
    BridgeError::new(
        "FEEDBACK_GITHUB",
        "GitHub feedback could not continue. Please try again.",
    )
}

fn client() -> Result<&'static Client, BridgeError> {
    static CLIENT: OnceLock<Result<Client, reqwest::Error>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .timeout(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(concat!("Code-Codex/", env!("CARGO_PKG_VERSION")))
                .build()
        })
        .as_ref()
        .map_err(|_| failed("GitHub connection", None, None))
}

async fn exchange(params: &[(&str, &str)]) -> Result<(Option<StatusCode>, Value), BridgeError> {
    let response = client()?
        .post(TOKEN_API)
        .header(header::ACCEPT, "application/json")
        .form(params)
        .send()
        .await;
    let Ok(response) = response else {
        return Ok((None, Value::Null));
    };
    let status = response.status();
    Ok(match response.bytes().await {
        Ok(body) => (Some(status), token_payload(&body)),
        Err(_) => (None, Value::Null),
    })
}

fn load_cache() -> Result<Option<Cached>, BridgeError> {
    authorization_cache::load(CLIENT_ID, REPO_ID)
        .map_err(|_| failed("read device authorization", None, None))
}

async fn saved_authorization() -> Result<Option<Cached>, BridgeError> {
    let current = match load_cache()? {
        Some(Cached::Authorization(current)) => current,
        other => return Ok(other),
    };
    let now = now_seconds();
    if current.usable_at(now) {
        return Ok(Some(Cached::Authorization(current)));
    }
    if current.refresh_at(now).is_none() {
        return Ok(None);
    }

    let _lock = authorization_cache::lock()
        .await
        .map_err(|_| failed("lock device authorization", None, None))?;
    let Some(cached) = load_cache()? else {
        return Ok(None);
    };
    let Cached::Authorization(current) = cached else {
        return Ok(Some(cached));
    };
    let now = now_seconds();
    if current.usable_at(now) {
        return Ok(Some(Cached::Authorization(current)));
    }
    let Some(refresh) = current.refresh_at(now) else {
        return Ok(None);
    };
    let (status, payload) = exchange(&[
        ("client_id", CLIENT_ID),
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh),
    ])
    .await?;
    let reason = payload["error"].as_str();
    if status.is_some_and(|status| status.is_success())
        && reason.is_none()
        && let Some(renewed) = Authorization::from_response(&payload)
    {
        if authorization_cache::save(CLIENT_ID, &renewed).is_err() {
            failed("save renewed device authorization", None, None);
        }
        return Ok(Some(Cached::Authorization(renewed)));
    }
    failed("renew device authorization", status, reason);
    if reason == Some("installation_missing_access") {
        save_public_receipt();
        return Ok(Some(Cached::PublicReceipt));
    }
    if matches!(
        reason,
        Some("bad_refresh_token" | "invalid_grant" | "expired_token" | "token_expired")
    ) {
        return Ok(None);
    }
    // This attempt can use the public receipt while a temporary failure leaves
    // the saved authorization available for a later refresh.
    Ok(Some(Cached::PublicReceipt))
}

fn save_public_receipt() {
    if authorization_cache::save_public_receipt(CLIENT_ID, REPO_ID).is_err() {
        failed("save public receipt mode", None, None);
    }
}

impl FeedbackPanel {
    fn slot(&self) -> std::sync::MutexGuard<'_, Option<Arc<Flow>>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn cancel(&self, session: Option<&str>) {
        let mut slot = self.slot();
        if slot
            .as_ref()
            .is_some_and(|flow| session.is_none_or(|id| id == flow.session))
            && let Some(flow) = slot.take()
        {
            flow.cancelled.cancel();
        }
    }

    pub(crate) async fn open(
        &self,
        session: &str,
        codex_version: &str,
        language: &str,
    ) -> Result<Value, BridgeError> {
        if session.len() != 36
            || !session
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        {
            return Err(BridgeError::invalid_request());
        }
        let mut nonce = [0_u8; 12];
        OsRng.fill_bytes(&mut nonce);
        let flow = Arc::new(Flow {
            session: session.into(),
            reference: format!(
                "CC-{}",
                nonce
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect::<String>()
            ),
            codex_version: public_version(codex_version).into(),
            cancelled: CancellationToken::new(),
            phase: AsyncMutex::new(Phase::Opening),
        });
        let previous = self.slot().replace(flow.clone());
        if let Some(previous) = previous {
            previous.cancelled.cancel();
        }
        tokio::select! {
            biased;
            _ = flow.cancelled.cancelled() => Err(no_feedback()),
            result = flow.open(language) => result,
        }
    }

    fn flow(&self, session: &str) -> Result<Arc<Flow>, BridgeError> {
        self.slot()
            .as_ref()
            .filter(|flow| flow.session == session)
            .cloned()
            .ok_or_else(no_feedback)
    }

    pub(crate) async fn status(&self, session: &str, language: &str) -> Result<Value, BridgeError> {
        let flow = self.flow(session)?;
        tokio::select! {
            biased;
            _ = flow.cancelled.cancelled() => Err(no_feedback()),
            result = flow.status(language) => result,
        }
    }

    pub(crate) async fn logs(&self, session: &str) -> Result<Value, BridgeError> {
        let flow = self.flow(session)?;
        if !matches!(*flow.phase.lock().await, Phase::Submit(_)) || flow.cancelled.is_cancelled() {
            return Err(no_feedback());
        }
        let text = crate::runtime_log::feedback_document()
            .map_err(|message| BridgeError::new("FEEDBACK_LOG", message))?;
        Ok(json!({"text": format!("{}\n{text}", flow.marker())}))
    }
}

fn no_feedback() -> BridgeError {
    BridgeError::new(
        "FEEDBACK_SESSION",
        "The feedback session is no longer available.",
    )
}

fn wait_ms(next: Instant) -> u64 {
    next.saturating_duration_since(Instant::now())
        .as_millis()
        .max(1) as u64
}

impl Grant {
    fn progress(&self) -> Value {
        json!({"phase": "authorize", "code": self.device.user_code, "waitMs": wait_ms(self.next.min(self.expires))})
    }
}

impl Receipt {
    fn progress(&self) -> Value {
        json!({"phase": "submit", "waitMs": wait_ms(self.next)})
    }
}

impl Flow {
    async fn open(&self, language: &str) -> Result<Value, BridgeError> {
        let mut phase = self.phase.lock().await;
        match saved_authorization().await {
            Ok(Some(Cached::Authorization(authorization))) => {
                return self.open_issue(&mut phase, language, Some(authorization));
            }
            Ok(Some(Cached::PublicReceipt)) | Err(_) => {
                return self.open_issue(&mut phase, language, None);
            }
            Ok(None) => {}
        }
        let response = client()?
            .post(DEVICE_API)
            .header(header::ACCEPT, "application/json")
            .form(&[("client_id", CLIENT_ID)])
            .send()
            .await
            .map_err(|_| failed("request device code", None, None))?;
        let status = response.status();
        if !status.is_success() {
            return Err(failed("request device code", Some(status), None));
        }
        let device: Device = response
            .json()
            .await
            .map_err(|_| failed("parse device code", Some(status), None))?;
        if device.device_code.is_empty()
            || device.user_code.is_empty()
            || device.expires_in == 0
            || device.expires_in > 900
        {
            return Err(failed("validate device code", Some(status), None));
        }
        let expires = Instant::now() + Duration::from_secs(device.expires_in);
        let interval = Duration::from_secs(device.interval.clamp(1, device.expires_in));
        if self.cancelled.is_cancelled() {
            return Err(no_feedback());
        }
        open_browser(&url::Url::parse(DEVICE_PAGE).expect("fixed device page"))?;
        let grant = Grant {
            device,
            expires,
            next: Instant::now() + interval,
            interval,
        };
        let progress = grant.progress();
        *phase = Phase::Authorize(grant);
        Ok(progress)
    }

    fn marker(&self) -> String {
        format!("<!-- Code-Codex feedback: {} -->", self.reference)
    }

    fn open_issue(
        &self,
        phase: &mut Phase,
        language: &str,
        authorization: Option<Authorization>,
    ) -> Result<Value, BridgeError> {
        if self.cancelled.is_cancelled() {
            return Err(no_feedback());
        }
        open_browser(&issue_url(
            &self.codex_version,
            &windows_version(),
            language,
            Some(&self.reference),
        ))?;
        let receipt = Receipt {
            authorization,
            etag: None,
            next: Instant::now() + RECEIPT_INTERVAL,
        };
        let progress = receipt.progress();
        *phase = Phase::Submit(receipt);
        Ok(progress)
    }

    async fn status(&self, language: &str) -> Result<Value, BridgeError> {
        let mut phase = self.phase.lock().await;
        match &mut *phase {
            Phase::Opening => Err(no_feedback()),
            Phase::Authorize(grant) => {
                if Instant::now() >= grant.expires {
                    return Err(BridgeError::new(
                        "FEEDBACK_EXPIRED",
                        "The GitHub code expired. Start feedback again for a new code.",
                    ));
                }
                if Instant::now() < grant.next {
                    return Ok(grant.progress());
                }
                let (status, payload) = exchange(&[
                    ("client_id", CLIENT_ID),
                    ("device_code", &grant.device.device_code),
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                    ("repository_id", REPO_ID),
                ])
                .await?;
                let reason = payload["error"].as_str();
                match reason {
                    Some("authorization_pending") => {}
                    Some("slow_down") => {
                        grant.interval += Duration::from_secs(5);
                        if let Some(interval) = number(&payload["interval"]) {
                            grant.interval = grant
                                .interval
                                .max(Duration::from_secs(interval.min(grant.device.expires_in)));
                        }
                    }
                    Some("access_denied") => {
                        return Err(BridgeError::new(
                            "FEEDBACK_DENIED",
                            "GitHub authorization was declined.",
                        ));
                    }
                    Some(
                        "expired_token"
                        | "token_expired"
                        | "incorrect_device_code"
                        | "bad_verification_code",
                    ) => {
                        return Err(BridgeError::new(
                            "FEEDBACK_EXPIRED",
                            "The GitHub code is no longer valid. Start feedback again for a new code.",
                        ));
                    }
                    Some("temporarily_unavailable" | "server_error") => {
                        grant.interval += Duration::from_secs(5)
                    }
                    _ if status.is_none_or(|s| {
                        s.is_server_error() || s == StatusCode::TOO_MANY_REQUESTS
                    }) =>
                    {
                        grant.interval += Duration::from_secs(5);
                    }
                    _ => {
                        let authorization = status
                            .filter(|s| s.is_success() && reason.is_none())
                            .and_then(|_| Authorization::from_response(&payload));
                        if let Some(auth) = &authorization {
                            let lock = authorization_cache::lock().await;
                            if lock.is_err() || authorization_cache::save(CLIENT_ID, auth).is_err()
                            {
                                failed("save device authorization", None, None);
                            }
                        } else {
                            failed("exchange device authorization", status, reason);
                            if reason == Some("installation_missing_access") {
                                match authorization_cache::lock().await {
                                    Ok(_lock) => {
                                        if !matches!(load_cache(), Ok(Some(Cached::Authorization(auth)))
                                            if auth.usable_at(now_seconds()) || auth.refresh_at(now_seconds()).is_some())
                                        {
                                            save_public_receipt();
                                        }
                                    }
                                    Err(_) => {
                                        failed("lock device authorization", None, None);
                                    }
                                }
                            }
                        }
                        // Keep the native form usable if the provider rejects the token exchange.
                        return self.open_issue(&mut phase, language, authorization);
                    }
                }
                grant.next = Instant::now() + grant.interval;
                Ok(grant.progress())
            }
            Phase::Submit(receipt) => self.receipt(receipt).await,
        }
    }

    async fn receipt(&self, receipt: &mut Receipt) -> Result<Value, BridgeError> {
        if Instant::now() < receipt.next {
            return Ok(receipt.progress());
        }
        receipt.next = Instant::now() + RECEIPT_INTERVAL;
        let mut request = client()?
            .get(ISSUE_API)
            .query(&[
                ("state", "all"),
                ("sort", "created"),
                ("direction", "desc"),
                ("per_page", "100"),
            ])
            .header(header::ACCEPT, "application/vnd.github+json");
        if let Some(etag) = &receipt.etag {
            request = request.header(header::IF_NONE_MATCH, etag);
        }
        if let Some(auth) = &receipt.authorization {
            request = request.bearer_auth(&auth.access_token);
        }
        let Ok(response) = request.send().await else {
            return Ok(receipt.progress());
        };
        match response.status() {
            StatusCode::NOT_MODIFIED => Ok(receipt.progress()),
            StatusCode::UNAUTHORIZED | StatusCode::NOT_FOUND if receipt.authorization.is_some() => {
                if let Some(auth) = receipt.authorization.take()
                    && response.status() == StatusCode::UNAUTHORIZED
                {
                    match authorization_cache::lock().await {
                        Ok(_lock) => {
                            if authorization_cache::expire(CLIENT_ID, REPO_ID, &auth.access_token)
                                .is_err()
                            {
                                failed("expire device authorization", None, None);
                            }
                        }
                        Err(_) => {
                            failed("lock device authorization", None, None);
                        }
                    }
                }
                receipt.etag = None;
                Ok(receipt.progress())
            }
            StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
                let headers = response.headers();
                let seconds = headers
                    .get(header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .or_else(|| {
                        headers
                            .get("x-ratelimit-reset")?
                            .to_str()
                            .ok()?
                            .parse::<u64>()
                            .ok()
                            .map(|reset| reset.saturating_sub(now_seconds()))
                    })
                    .unwrap_or(60);
                receipt.next =
                    Instant::now() + RECEIPT_INTERVAL.max(Duration::from_secs(seconds.min(3600)));
                Ok(receipt.progress())
            }
            status if status.is_success() => {
                let etag = response.headers().get(header::ETAG).cloned();
                let issues: Vec<Value> = response
                    .json()
                    .await
                    .map_err(|_| failed("read Issue receipt", Some(status), None))?;
                receipt.etag = etag;
                issue_number(&issues, &self.reference, &self.marker()).map_or_else(
                    || Ok(receipt.progress()),
                    |number| Ok(json!({"phase":"done","number":number})),
                )
            }
            status if status.is_server_error() => Ok(receipt.progress()),
            status => Err(failed("read Issue receipt", Some(status), None)),
        }
    }
}

fn token_payload(bytes: &[u8]) -> Value {
    serde_json::from_slice::<Value>(bytes)
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| {
            Value::Object(
                url::form_urlencoded::parse(bytes)
                    .map(|(key, value)| (key.into_owned(), Value::String(value.into_owned())))
                    .collect(),
            )
        })
}

fn issue_number(issues: &[Value], reference: &str, marker: &str) -> Option<u64> {
    let suffix = format!("[{reference}]");
    issues
        .iter()
        .filter(|issue| issue.get("pull_request").is_none())
        .find_map(|issue| {
            let matched = issue["title"]
                .as_str()
                .is_some_and(|title| title.ends_with(&suffix))
                || issue["body"]
                    .as_str()
                    .is_some_and(|body| body.contains(marker));
            matched
                .then(|| issue["number"].as_u64().filter(|number| *number > 0))
                .flatten()
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_only_the_current_report_and_accepts_a_title_edit() {
        let issues = vec![
            json!({"number": 1, "title": "[CC-other]"}),
            json!({"number": 2, "title": "[CC-test]", "pull_request": {}}),
            json!({"number": 3, "title": "Edited", "body": "text\n<!-- Code-Codex feedback: CC-test -->"}),
        ];
        assert_eq!(
            issue_number(&issues, "CC-test", "<!-- Code-Codex feedback: CC-test -->"),
            Some(3)
        );
        assert_eq!(
            issue_number(
                &issues[..2],
                "CC-test",
                "<!-- Code-Codex feedback: CC-test -->"
            ),
            None
        );
    }

    #[test]
    fn accepts_json_and_form_encoded_device_tokens() {
        for raw in [
            br#"{"access_token":"synthetic-token","expires_in":8}"#.as_slice(),
            b"access_token=synthetic-token&expires_in=8",
        ] {
            let auth = Authorization::from_response(&token_payload(raw)).unwrap();
            assert_eq!(auth.access_token, "synthetic-token");
            assert!(!auth.usable_at(now_seconds() + 9));
        }
    }
}
