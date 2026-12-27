//! Anonymous public X profiles. Never attach to a personal browser or use login data.
use cdp_client::BridgeError;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::sync::{Mutex, mpsc, oneshot};

mod reader;
const TIMELINE: &str =
    "/data/user_result_by_screen_name/result/profile_user_originals_timeline/timeline/instructions";

fn handle(s: &str) -> bool {
    (1..=15).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn timeline(page: &str) -> Option<Value> {
    for (i, _) in page.match_indices("value:\"{") {
        let mut stream = serde_json::Deserializer::from_str(&page[i + 6..]).into_iter::<String>();
        let Some(Ok(raw)) = stream.next() else {
            continue;
        };
        if !raw.contains("profile_user_originals_timeline") {
            continue;
        }
        let mut data: Value = serde_json::from_str(&raw).ok()?;
        return Some(data.pointer_mut(TIMELINE)?.take());
    }
    None
}

fn author(t: &Value) -> Option<Value> {
    let user = &t["core"]["user_results"]["result"];
    let h = user["core"]["screen_name"].as_str().filter(|s| handle(s))?;
    let name = user["core"]["name"].as_str()?;
    Some(json!({"handle":h,"name":name,"avatar":user["avatar"]["image_url"]}))
}

fn post(t: &Value, nested: bool) -> Option<Value> {
    let mut item = author(t)?;
    let id = t["rest_id"]
        .as_str()
        .filter(|id| id.parse::<u64>().is_ok())?;
    let details = &t["details"];
    let note = &t["note_tweet"]["note_tweet_results"]["result"];
    let mut text = if let Some(long) = note["text"].as_str() {
        long.to_owned()
    } else {
        let full = details["full_text"].as_str()?;
        let range = &details["display_text_range"];
        let start = range[0].as_u64().unwrap_or(0);
        let end = range[1].as_u64().unwrap_or(u64::MAX);
        full.chars()
            .skip(start as usize)
            .take(end.saturating_sub(start) as usize)
            .collect()
    };
    for links in [&note["entity_set"]["urls"], &t["url_entities"]] {
        for link in links.as_array().into_iter().flatten() {
            if let (Some(url), Some(expanded)) =
                (link["url"].as_str(), link["expanded_url"].as_str())
            {
                if url.starts_with("https://t.co/") {
                    text = text.replace(url, expanded);
                }
            }
        }
    }
    let images: Vec<_> = t["media_entities2"].as_array().into_iter().flatten().filter_map(|m| {
        let img = m["media_url_https"].as_str()?.strip_prefix("https://pbs.twimg.com/")?;
        Some(json!({"img":format!("https://pbs.twimg.com/{img}"),"video":m["type"]!="photo","alt":m["ext_alt_text"]}))
    }).collect();
    if let Some(lang) = t["legacy"]["lang"].as_str() {
        item["lang"] = json!(lang);
    }
    item["id"] = json!(id);
    item["ts"] = json!(details["created_at_ms"].as_u64()?);
    item["text"] = json!(
        text.trim()
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
    );
    item["images"] = json!(images);
    if !nested {
        if let Some(q) = post(&t["quoted_tweet_results"]["result"], true) {
            item["quote"] = q;
        }
    }
    Some(item)
}

fn parse(instructions: &Value, user: &str, seen: &[Value]) -> Option<Value> {
    let mut account = None;
    let mut posts = Vec::new();
    for group in instructions.as_array()? {
        for entry in group
            .get("entry")
            .into_iter()
            .chain(group["entries"].as_array().into_iter().flatten())
        {
            let t = &entry["content"]["itemContent"]["tweet_results"]["result"];
            let Some(h) = t
                .pointer("/core/user_results/result/core/screen_name")
                .and_then(Value::as_str)
            else {
                continue;
            };
            if !user.eq_ignore_ascii_case(h) {
                continue;
            }
            if account.is_none() {
                account = author(t);
            }
            if !seen.contains(&t["rest_id"]) {
                if let Some(item) = post(t, false) {
                    posts.push(item)
                }
            }
        }
    }
    Some(json!({"account":account?,"posts":posts}))
}

// The detail response contains the focal item and ordered conversation branches.
fn thread(data: &Value, job: &Job, root: &str) -> Option<Value> {
    let groups = data
        .pointer("/data/threaded_conversation_with_injections_v2/instructions")?
        .as_array()?;
    let entries = groups
        .iter()
        .flat_map(|g| g["entries"].as_array().into_iter().flatten())
        .map(|e| &e["content"]);
    let focal = entries
        .clone()
        .map(|e| &e["itemContent"]["tweet_results"]["result"])
        .find(|t| t["rest_id"] == root)?;
    let account = author(focal)?;
    if !account["handle"].as_str()?.eq_ignore_ascii_case(&job.user) {
        return None;
    }
    let owner = focal["core"]["user_results"]["result"]["rest_id"].as_str()?;
    let mut chain = std::collections::HashSet::from([root]);
    let mut posts = Vec::new();
    for item in entries.flat_map(|e| e["items"].as_array().into_iter().flatten()) {
        let t = &item["item"]["itemContent"]["tweet_results"]["result"];
        let Some(parent) = t["reply_to_results"]["rest_id"].as_str() else {
            continue;
        };
        if !chain.contains(parent) || t["core"]["user_results"]["result"]["rest_id"] != owner {
            continue;
        }
        let Some(id) = t["rest_id"].as_str() else {
            continue;
        };
        if !chain.insert(id) || job.seen.contains(&t["rest_id"]) {
            continue;
        }
        if let Some(mut reply) = post(t, false) {
            reply["root"] = json!(root);
            posts.push(reply);
        }
    }
    Some(json!({"account":account,"posts":posts}))
}

type Reply = oneshot::Sender<Result<Value, BridgeError>>;
struct Job {
    user: String,
    seen: Vec<Value>,
    root: Option<String>,
    burst: bool,
    reply: Reply,
}
static QUEUE: Mutex<Option<mpsc::Sender<Job>>> = Mutex::const_new(None);

pub(crate) async fn read(params: Value) -> Result<Value, BridgeError> {
    let user = params["handle"]
        .as_str()
        .filter(|s| handle(s))
        .ok_or_else(BridgeError::invalid_request)?
        .to_owned();
    let seen = params["seen"]
        .as_array()
        .ok_or_else(BridgeError::invalid_request)?
        .clone();
    let (reply, rx) = oneshot::channel();
    let root = params
        .get("root")
        .map(|v| {
            v.as_str()
                .filter(|s| !s.is_empty() && s.len() <= 20 && s.bytes().all(|c| c.is_ascii_digit()))
                .map(str::to_owned)
                .ok_or_else(BridgeError::invalid_request)
        })
        .transpose()?;
    let burst = root.is_some() && params["burst"] == true;
    let mut job = Job {
        user,
        seen,
        reply,
        root,
        burst,
    };
    let mut queue = QUEUE.lock().await;
    if let Some(tx) = queue.as_ref() {
        match tx.try_send(job) {
            Ok(()) => {
                drop(queue);
                return rx.await.map_err(|_| offline())?;
            }
            Err(mpsc::error::TrySendError::Full(_)) => {
                return Err(BridgeError::new(
                    "PULSE_BUSY",
                    "Public reader queue is full.",
                ));
            }
            Err(mpsc::error::TrySendError::Closed(j)) => job = j,
        }
    }
    let (tx, jobs) = mpsc::channel(8);
    *queue = Some(tx);
    drop(queue);
    tokio::spawn(reader::run(job, jobs));
    rx.await.map_err(|_| offline())?
}
fn offline() -> BridgeError {
    BridgeError::new("PULSE_UNAVAILABLE", "Public reader stopped.")
}
