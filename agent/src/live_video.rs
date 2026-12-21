// Service side of the live video view (see video_sender.rs for the helper
// side, and docs/architecture/live-view.md for the whole path). Passes a
// viewer's connection offer to the helper and its answer back, and keeps the
// list of views the backend currently allows.
//
// Video goes straight from the laptop to the viewer's browser, so the
// backend can't cut it off by simply not relaying it. Instead every view has
// to be kept alive: the backend repeats the list of allowed views
// (`video:lease`), and this process repeats it to the helper. A view missing
// from the list ends, and so does everything when the backend goes quiet.

use std::collections::HashSet;
use std::io::Read;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::helper_ipc::{run_with_timeout, write_request, HelperRequest, VideoAnswer, WireIceServer, PIPE_NAME};

/// Longer than the helper takes to collect network routes, shorter than the
/// backend waits for the answer.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(8);
const SYNC_TIMEOUT: Duration = Duration::from_secs(2);

/// How often the helper is told which views are allowed. Well inside the
/// time after which it gives up on its own (video_sender's SYNC_TIMEOUT).
const SYNC_INTERVAL: Duration = Duration::from_secs(3);

/// The backend repeats the allowed views every 10 seconds; missing three in
/// a row ends them.
const LEASE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoOffer {
    pub view_id: String,
    sdp: String,
    #[serde(default)]
    ice_servers: Vec<WireIceServer>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStop {
    pub view_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoLease {
    pub view_ids: Vec<String>,
}

/// The views the backend allows right now.
struct Allowed {
    views: HashSet<String>,
    confirmed_at: Instant,
    keeping_alive: bool,
}

impl Allowed {
    fn add(&mut self, view_id: String, now: Instant) {
        self.views.insert(view_id);
        self.confirmed_at = now;
    }

    /// Applies a list from the backend. It only ever removes: a view starts
    /// with an offer, so an id this process never saw one for means nothing.
    fn renew(&mut self, listed: &[String], now: Instant) {
        self.views.retain(|id| listed.contains(id));
        self.confirmed_at = now;
    }

    fn expire(&mut self, now: Instant) {
        if now.duration_since(self.confirmed_at) > LEASE_TIMEOUT {
            self.views.clear();
        }
    }
}

static ALLOWED: Mutex<Option<Allowed>> = Mutex::new(None);

fn with_allowed<T>(f: impl FnOnce(&mut Allowed) -> T) -> T {
    let mut guard = ALLOWED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f(guard.get_or_insert_with(|| Allowed { views: HashSet::new(), confirmed_at: Instant::now(), keeping_alive: false }))
}

/// Marks a view as allowed. Called as soon as its offer arrives, so that a
/// stop or list received right after it is applied to it.
pub fn allow(view_id: &str) {
    let start = with_allowed(|allowed| {
        allowed.add(view_id.to_string(), Instant::now());
        !std::mem::replace(&mut allowed.keeping_alive, true)
    });
    if start {
        tokio::spawn(keep_alive());
    }
}

/// Has the helper start sending video for `offer`; returns its answer.
pub async fn answer(offer: VideoOffer) -> Result<String, String> {
    let view_id = offer.view_id.clone();
    let result = tokio::task::spawn_blocking(move || request_answer(offer))
        .await
        .unwrap_or_else(|e| Err(format!("video offer task panicked: {e}")));
    if result.is_err() {
        stop(&view_id);
    }
    result
}

pub fn stop(view_id: &str) {
    with_allowed(|allowed| allowed.views.remove(view_id));
    sync_soon();
}

pub fn renew(view_ids: &[String]) {
    with_allowed(|allowed| allowed.renew(view_ids, Instant::now()));
    sync_soon();
}

/// Ends every view: the backend connection is gone, so nothing vouches for
/// them any more.
pub fn stop_all() {
    with_allowed(|allowed| allowed.views.clear());
    sync_soon();
}

fn sync_soon() {
    tokio::task::spawn_blocking(sync_helper);
}

/// Repeats the allowed views to the helper until none are left.
async fn keep_alive() {
    loop {
        tokio::time::sleep(SYNC_INTERVAL).await;
        let done = with_allowed(|allowed| {
            allowed.expire(Instant::now());
            if allowed.views.is_empty() {
                allowed.keeping_alive = false;
            }
            allowed.views.is_empty()
        });
        let _ = tokio::task::spawn_blocking(sync_helper).await;
        if done {
            return;
        }
    }
}

fn sync_helper() {
    let sent = run_with_timeout(SYNC_TIMEOUT, || {
        let mut pipe = open_pipe(SYNC_TIMEOUT)?;
        // Read only once the pipe is open: a list from before a wait could
        // miss a view offered in the meantime, and end it.
        let view_ids = with_allowed(|allowed| allowed.views.iter().cloned().collect());
        write_request(&mut pipe, &HelperRequest::VideoSync { view_ids }).map_err(|e| e.to_string())
    });
    // Not fatal: the next one follows shortly, and the helper stops by
    // itself if they keep failing.
    if !matches!(sent, Some(Ok(()))) {
        tracing::debug!("Couldn't tell the helper which live views are allowed: {sent:?}");
    }
}

fn request_answer(offer: VideoOffer) -> Result<String, String> {
    run_with_timeout(ANSWER_TIMEOUT, move || {
        let mut pipe = open_pipe(ANSWER_TIMEOUT)?;
        let request = HelperRequest::VideoOffer { view_id: offer.view_id, sdp: offer.sdp, ice_servers: offer.ice_servers };
        write_request(&mut pipe, &request).map_err(|e| format!("Failed to send the video offer to the helper: {e}"))?;
        let mut reply = Vec::new();
        pipe.read_to_end(&mut reply).map_err(|e| format!("Failed to read the helper's video answer: {e}"))?;
        let answer: VideoAnswer = serde_json::from_slice(&reply).map_err(|e| format!("Malformed video answer: {e}"))?;
        match (answer.sdp, answer.error) {
            (Some(sdp), _) => Ok(sdp),
            (None, Some(error)) => Err(error),
            (None, None) => Err("The helper gave no answer".into()),
        }
    })
    .unwrap_or_else(|| Err(format!("The helper didn't answer within {ANSWER_TIMEOUT:?}")))
}

/// Opens the helper pipe, waiting out the moments when it is busy with
/// another request (231) or between two of them (2).
fn open_pipe(timeout: Duration) -> Result<std::fs::File, String> {
    let start = Instant::now();
    loop {
        match std::fs::OpenOptions::new().read(true).write(true).open(PIPE_NAME) {
            Ok(pipe) => return Ok(pipe),
            Err(e) => {
                let wait = match e.raw_os_error() {
                    Some(231) => timeout,
                    Some(2) => Duration::from_millis(500),
                    _ => Duration::ZERO,
                };
                if start.elapsed() >= wait {
                    return Err(format!("Could not connect to helper pipe (is the helper running for the logged-in user?): {e}"));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(ids: &[&str], now: Instant) -> Allowed {
        Allowed { views: ids.iter().map(|id| id.to_string()).collect(), confirmed_at: now, keeping_alive: true }
    }

    #[test]
    fn a_view_missing_from_the_list_is_ended() {
        let now = Instant::now();
        let mut state = allowed(&["a", "b"], now);
        state.renew(&["b".into()], now);
        assert_eq!(state.views, HashSet::from(["b".to_string()]));
    }

    #[test]
    fn a_list_never_adds_a_view_that_had_no_offer() {
        let now = Instant::now();
        let mut state = allowed(&["a"], now);
        state.renew(&["a".into(), "never-offered".into()], now);
        assert_eq!(state.views, HashSet::from(["a".to_string()]));
    }

    #[test]
    fn views_end_when_the_backend_goes_quiet() {
        let now = Instant::now();
        let mut state = allowed(&["a"], now);
        state.expire(now + LEASE_TIMEOUT);
        assert_eq!(state.views.len(), 1, "still within the allowance");
        state.expire(now + LEASE_TIMEOUT + Duration::from_secs(1));
        assert!(state.views.is_empty());
    }

    #[test]
    fn parses_an_offer_as_the_backend_sends_it() {
        let offer: VideoOffer = serde_json::from_str(
            r#"{"viewId":"v1","sdp":"v=0","iceServers":[{"urls":["stun:a"]},{"urls":["turn:b"],"username":"u","credential":"p"}]}"#,
        )
        .unwrap();
        assert_eq!(offer.view_id, "v1");
        assert_eq!(offer.ice_servers.len(), 2);
        assert_eq!(offer.ice_servers[1].credential.as_deref(), Some("p"));
    }
}
