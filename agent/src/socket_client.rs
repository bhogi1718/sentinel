use rust_socketio::asynchronous::{Client, ClientBuilder};
use rust_socketio::Payload;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{oneshot, Notify};
use tracing::{error, info, warn};

use crate::commands::executor;
use crate::commands::{CommandRequest, CommandType};
use crate::events::types::{EventType, ReportedEvent};
use crate::files::{self, FileDownloadRequest, FileListRequest};
use crate::live_video::{self, VideoLease, VideoOffer, VideoStop};
use crate::metrics::{self, MetricsRequest};
use crate::processes::{self, ProcessListRequest};
use crate::screenshot::{self, ScreenshotRequest};
use crate::win_eventlog::{self, EventLogRequest};
use crate::win_services::{self, ServiceControlRequest, ServicesListRequest};

const RECONNECT_DELAY: Duration = Duration::from_secs(5);

/// Live-view defaults, used when the server omits a field in stream:start.
/// Conservative on purpose: a modest frame rate and width keep the per-
/// frame byte cost low enough to stay smooth over the Socket.IO transport
/// on a small host, and are plenty for "watch what's happening on the
/// laptop" rather than gaming-grade video.
const DEFAULT_STREAM_MAX_WIDTH: u32 = 1280;
const DEFAULT_STREAM_QUALITY: u8 = 55;
const DEFAULT_STREAM_INTERVAL_MS: u64 = 500;

/// Parsed stream:start request. The session id (a UUID string) is prefixed
/// onto every frame's binary payload the same 36-byte way screenshot and
/// download chunks are, so the server can correlate frames to the session
/// and drop any that arrive after a stop.
#[derive(Debug, serde::Deserialize)]
struct StreamStartRequest {
    #[serde(rename = "sessionId")]
    session_id: String,
    #[serde(rename = "maxWidth")]
    max_width: Option<u32>,
    quality: Option<u8>,
    #[serde(rename = "intervalMs")]
    interval_ms: Option<u64>,
}

#[derive(Debug, serde::Deserialize)]
struct StreamStopRequest {
    #[serde(rename = "sessionId")]
    session_id: Option<String>,
}

/// Cancellation handle for the one active live-view session, if any. The
/// stream:start handler stores a fresh Notify here and spawns the capture
/// loop; stream:stop (or a disconnect) takes it back out and notifies it,
/// which makes the loop exit on its next tick. A plain Mutex<Option<..>> is
/// enough because single-owner Sentinel has at most one laptop and real-
/// istically one viewer - a second stream:start just supersedes the first.
type ActiveStream = Arc<Mutex<Option<Arc<Notify>>>>;

/// A connected client plus the handle used to force a reconnect if this
/// client turns out to be unable to actually send (see connect()'s doc
/// comment). Published together via the watch channel in agent_runtime.rs
/// so every watcher that reports events has access to both.
pub type ConnectedClient = (Client, Arc<Notify>);

/// Wall-clock time of the last packet this connection observed from the
/// server (any named event - see the `on_any` registration in `connect()`),
/// guarded by a plain (non-async) `Mutex` since updates and reads are both
/// just a cheap `Instant` swap/copy, never held across an `.await`. Used
/// only by `run_connection_manager`'s watchdog branch in agent_runtime.rs -
/// see that module for why an *external* idle check is still worth having
/// even after handlers were decoupled from the read loop below.
pub type LastActivity = Arc<Mutex<Instant>>;

fn touch(last_activity: &LastActivity) {
    if let Ok(mut guard) = last_activity.lock() {
        *guard = Instant::now();
    }
}

pub struct SocketClient {
    server_url: String,
    device_token: String,
    browse_root: PathBuf,
    allow_scripts: bool,
}

impl SocketClient {
    pub fn new(server_url: String, device_token: String, browse_root: PathBuf, allow_scripts: bool) -> Self {
        Self {
            server_url,
            device_token,
            browse_root,
            allow_scripts,
        }
    }

    /// Connects to the /agent namespace, retrying indefinitely with a fixed
    /// delay on failure. Returns the connected client, a receiver that
    /// resolves the moment the server-side "disconnect" event fires, a
    /// shared Notify that any event handler can trigger to force an
    /// immediate reconnect - so the caller knows exactly when to reconnect
    /// instead of polling - and a shared last-activity timestamp for the
    /// idle watchdog in agent_runtime.rs's `run_connection_manager`.
    ///
    /// The Notify exists because rust_socketio's disconnect callback is
    /// purely read-driven: a failed emit() (e.g. a dead TCP connection)
    /// does NOT flip the crate's internal connected state or fire its
    /// disconnect callback on its own - it only returns an Err to the
    /// caller. Without this, a single failed emit leaves the client in a
    /// zombie state that looks "connected" forever while unable to send or
    /// receive anything. Every handler below that emits must call
    /// force_reconnect.notify_one() on failure rather than just logging it.
    ///
    /// Crucially, this does not return until the namespace-level "connect"
    /// event has actually fired. `ClientBuilder::connect()` resolving only
    /// means the namespace CONNECT packet was *sent* - the server's ack that
    /// the socket has actually joined the namespace arrives asynchronously
    /// afterward. Emitting before that ack completes gets silently dropped
    /// server-side, since the socket isn't considered part of the namespace
    /// yet.
    ///
    /// Every `.on(...)` handler below spawns its actual work with
    /// `tokio::spawn` instead of awaiting it inline. This matters more than
    /// it looks: rust_socketio (0.6.0) drives the whole connection - reading
    /// packets, replying to pings, noticing disconnects - from a single task
    /// (`Client::poll_stream`) that calls straight into `Client::callback`,
    /// which `.await`s each registered handler *in place* before it will
    /// read the next packet (see `asynchronous/client/client.rs` upstream:
    /// `as_stream` -> `handle_socketio_packet` -> `handle_event` ->
    /// `callback`, all `.await`ed in a chain with no task boundary). A
    /// handler that never returns - which, before the `run_with_timeout`
    /// fixes in processes/mod.rs and screenshot/mod.rs, an unresponsive
    /// helper pipe could cause - therefore doesn't just fail its own
    /// request: it wedges that single task forever, which stops the crate
    /// from ever reading another packet, which means it never sees a
    /// disconnect and this agent's own reconnect logic (driven by that same
    /// disconnect signal) never runs either. The OS process stays alive and
    /// "Running" the whole time, silently doing nothing. Spawning each
    /// handler means the dispatch task only has to hand off work, not wait
    /// for it, so no handler - however long it takes or however badly it
    /// misbehaves - can ever block the read loop again.
    pub async fn connect(&self) -> (Client, oneshot::Receiver<()>, Arc<Notify>, LastActivity) {
        loop {
            // The backend only offers live video to agents that say they can
            // send it; to an older one it asks for still frames.
            let auth = serde_json::json!({
                "token": self.device_token,
                "capabilities": ["video"],
                "version": env!("CARGO_PKG_VERSION"),
                "canUpdate": crate::update::embedded_public_key().is_some(),
            });
            let (disconnect_tx, disconnect_rx) = oneshot::channel::<()>();
            let disconnect_tx = std::sync::Arc::new(std::sync::Mutex::new(Some(disconnect_tx)));
            let (ready_tx, ready_rx) = oneshot::channel::<()>();
            let ready_tx = std::sync::Arc::new(std::sync::Mutex::new(Some(ready_tx)));
            let force_reconnect = Arc::new(Notify::new());
            let last_activity: LastActivity = Arc::new(Mutex::new(Instant::now()));
            let active_stream: ActiveStream = Arc::new(Mutex::new(None));

            let result = ClientBuilder::new(self.server_url.clone())
                .namespace("/agent")
                .auth(auth)
                // rust_socketio maps the string "open" (not "connect") to
                // Event::Connect - "connect" would silently register a
                // no-op custom event that the server never emits.
                .on("open", {
                    let ready_tx = ready_tx.clone();
                    move |_, _| {
                        let ready_tx = ready_tx.clone();
                        Box::pin(async move {
                            if let Some(tx) = ready_tx.lock().unwrap().take() {
                                let _ = tx.send(());
                            }
                        })
                    }
                })
                .on("connect_error", |payload, _| {
                    Box::pin(async move {
                        error!("Agent socket connect_error: {:?}", payload);
                    })
                })
                // Fires for every named event this socket receives (see
                // rust_socketio's Client::callback, which invokes on_any
                // alongside the specific .on() handler for
                // Event::Message/Event::Custom). Used only to prove to the
                // watchdog in agent_runtime.rs that the connection is still
                // alive and dispatching - deliberately just a Mutex-guarded
                // Instant swap so it's safe to run inline, unlike the
                // handlers below.
                .on_any({
                    let last_activity = last_activity.clone();
                    move |_, _, _| {
                        touch(&last_activity);
                        Box::pin(async move {})
                    }
                })
                .on("command:execute", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_command(payload, client, force_reconnect));
                        })
                    }
                })
                .on("script:request", {
                    let force_reconnect = force_reconnect.clone();
                    let allow_scripts = self.allow_scripts;
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_script_request(payload, client, force_reconnect, allow_scripts));
                        })
                    }
                })
                .on("lost:set", move |payload, _client| {
                    Box::pin(async move {
                        if let Some(request) = parse_request::<crate::lost_mode::LostRequest>(payload, "lost:set") {
                            crate::lost_mode::apply(request, &crate::lost_mode::WAKE);
                        }
                    })
                })
                .on("update:request", {
                    let force_reconnect = force_reconnect.clone();
                    let server_url = self.server_url.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        let server_url = server_url.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_update_request(payload, client, force_reconnect, server_url));
                        })
                    }
                })
                .on("services:list:request", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_services_list_request(payload, client, force_reconnect));
                        })
                    }
                })
                .on("services:control:request", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_service_control_request(payload, client, force_reconnect));
                        })
                    }
                })
                .on("eventlog:request", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_eventlog_request(payload, client, force_reconnect));
                        })
                    }
                })
                .on("process:list:request", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_process_list_request(payload, client, force_reconnect));
                        })
                    }
                })
                .on("metrics:request", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_metrics_request(payload, client, force_reconnect));
                        })
                    }
                })
                .on("files:list:request", {
                    let browse_root = self.browse_root.clone();
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let browse_root = browse_root.clone();
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_files_list_request(payload, client, browse_root, force_reconnect));
                        })
                    }
                })
                .on("files:download:request", {
                    let browse_root = self.browse_root.clone();
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let browse_root = browse_root.clone();
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_files_download_request(payload, client, browse_root, force_reconnect));
                        })
                    }
                })
                .on("screenshot:request", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_screenshot_request(payload, client, force_reconnect));
                        })
                    }
                })
                .on("stream:start", {
                    let force_reconnect = force_reconnect.clone();
                    let active_stream = active_stream.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        let active_stream = active_stream.clone();
                        Box::pin(async move {
                            tokio::spawn(handle_stream_start(payload, client, force_reconnect, active_stream));
                        })
                    }
                })
                .on("stream:stop", {
                    let active_stream = active_stream.clone();
                    move |payload, _client| {
                        let active_stream = active_stream.clone();
                        Box::pin(async move {
                            handle_stream_stop(payload, &active_stream);
                        })
                    }
                })
                // The view lists are updated inline, before any await, so
                // these three take effect in the order they were sent.
                .on("video:offer", {
                    let force_reconnect = force_reconnect.clone();
                    move |payload, client| {
                        let force_reconnect = force_reconnect.clone();
                        Box::pin(async move {
                            if let Some(offer) = parse_payload::<VideoOffer>("video:offer", payload) {
                                live_video::allow(&offer.view_id);
                                tokio::spawn(handle_video_offer(offer, client, force_reconnect));
                            }
                        })
                    }
                })
                .on("video:stop", |payload, _client| {
                    Box::pin(async move {
                        if let Some(stop) = parse_payload::<VideoStop>("video:stop", payload) {
                            live_video::stop(&stop.view_id);
                        }
                    })
                })
                .on("video:lease", |payload, _client| {
                    Box::pin(async move {
                        if let Some(lease) = parse_payload::<VideoLease>("video:lease", payload) {
                            live_video::renew(&lease.view_ids);
                        }
                    })
                })
                .on("annotation:update", {
                    move |payload, _client| {
                        Box::pin(async move {
                            handle_annotation_update(payload);
                        })
                    }
                })
                .on("annotation:clear", {
                    move |_payload, _client| {
                        Box::pin(async move {
                            tokio::task::spawn_blocking(crate::annotation::clear);
                        })
                    }
                })
                .on("disconnect", {
                    let disconnect_tx = disconnect_tx.clone();
                    let active_stream = active_stream.clone();
                    move |_, _| {
                        let disconnect_tx = disconnect_tx.clone();
                        let active_stream = active_stream.clone();
                        Box::pin(async move {
                            warn!("Agent socket disconnected");
                            // Stop any in-flight live view: its frames would
                            // only fail to emit on this dead socket anyway.
                            cancel_active_stream(&active_stream);
                            // Live video doesn't use this socket, but the
                            // backend can no longer say who may watch.
                            live_video::stop_all();
                            if let Some(tx) = disconnect_tx.lock().unwrap().take() {
                                let _ = tx.send(());
                            }
                        })
                    }
                })
                .connect()
                .await;

            match result {
                Ok(client) => {
                    // Wait for the namespace connect ack, with a bounded
                    // timeout so a server that never acks doesn't hang the
                    // agent forever - if it times out, loop and retry.
                    match tokio::time::timeout(Duration::from_secs(10), ready_rx).await {
                        Ok(Ok(())) => {
                            info!("Connected to Sentinel backend at {}", self.server_url);
                            return (client, disconnect_rx, force_reconnect, last_activity);
                        }
                        _ => {
                            error!("Namespace connect ack not received in time. Retrying in {:?}...", RECONNECT_DELAY);
                            tokio::time::sleep(RECONNECT_DELAY).await;
                        }
                    }
                }
                Err(e) => {
                    error!("Failed to connect to backend: {e}. Retrying in {:?}...", RECONNECT_DELAY);
                    tokio::time::sleep(RECONNECT_DELAY).await;
                }
            }
        }
    }

    /// Emits an event:report and waits for the server's ack (up to the given
    /// timeout) before returning, logging the true outcome. Emitting
    /// successfully only means the packet was sent - it says nothing about
    /// whether the server actually received and processed it, so this
    /// function does not consider the report "done" until the ack callback
    /// itself fires.
    pub async fn report_event(client: &Client, event: ReportedEvent, force_reconnect: &Notify) {
        const ACK_TIMEOUT: Duration = Duration::from_secs(10);

        let payload = match serde_json::to_value(&event) {
            Ok(v) => v,
            Err(e) => {
                error!("Failed to serialize event {:?}: {e}", event.event_type);
                return;
            }
        };

        let (ack_tx, ack_rx) = oneshot::channel::<Payload>();
        let ack_tx = std::sync::Arc::new(std::sync::Mutex::new(Some(ack_tx)));

        let emit_result = client
            .emit_with_ack(
                "event:report",
                payload,
                ACK_TIMEOUT,
                move |ack: Payload, _| {
                    let ack_tx = ack_tx.clone();
                    Box::pin(async move {
                        if let Some(tx) = ack_tx.lock().unwrap().take() {
                            let _ = tx.send(ack);
                        }
                    })
                },
            )
            .await;

        if let Err(e) = emit_result {
            error!("Failed to send event {:?}: {e}", event.event_type);
            force_reconnect.notify_one();
            return;
        }

        match tokio::time::timeout(ACK_TIMEOUT, ack_rx).await {
            Ok(Ok(ack)) => info!("Reported event {} (server ack: {:?})", event.event_type, ack),
            Ok(Err(_)) => error!("Ack channel closed before receiving a response for event {:?}", event.event_type),
            Err(_) => {
                // The local emit succeeded but no ack ever came back - a
                // classic symptom of a half-duplex-broken connection (writes
                // still go out, nothing comes back in) that the crate's own
                // read-driven disconnect detection can't see on its own.
                // Treat it the same as a failed emit: force a reconnect
                // rather than silently logging this and waiting for the
                // next report to (maybe) notice the same thing.
                error!("No ack received from server for event {:?} within {ACK_TIMEOUT:?} - forcing reconnect", event.event_type);
                force_reconnect.notify_one();
            }
        }
    }
}

/// Handles an incoming command:execute from the server. The server has no
/// way to receive a Socket.IO-style ack reply from this crate (see
/// executor module docs), so the outcome is reported back via a plain
/// command:ack event instead, carrying the same commandId the server sent.
async fn handle_command(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Payload::Text(values) = payload else {
        error!("command:execute payload was not the expected Text variant");
        return;
    };

    let Some(first) = values.first() else {
        error!("command:execute payload was empty");
        return;
    };

    let request: CommandRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse command:execute payload: {e}");
            return;
        }
    };

    info!("Executing command {:?} (id: {})", request.command_type, request.command_id);

    // Windows gives no passive observer (WM_QUERYENDSESSION, the SCM's
    // Shutdown control) any way to tell a restart from a plain shutdown -
    // only the caller of ExitWindowsEx knows which one it asked for. Since
    // we're that caller for a remote Restart command, report RESTART here,
    // before dispatching the blocking call below, rather than letting
    // power_watcher.rs report the generic SHUTDOWN it would otherwise see.
    if request.command_type == CommandType::Restart {
        SocketClient::report_event(&client, ReportedEvent::new(EventType::Restart), &force_reconnect).await;
    }

    // Win32 calls in executor::execute are blocking (process creation,
    // token duplication) - run them off the async runtime's worker
    // threads so a slow command can't stall event watchers or the
    // connection's own message pump. Cloned rather than moved outright
    // since KillProcess's payload means CommandType is no longer Copy, and
    // the log lines below still need to describe which command this was.
    let command_type_for_log = request.command_type.clone();
    let result = tokio::task::spawn_blocking(move || executor::execute(request.command_type))
        .await
        .unwrap_or_else(|e| Err(format!("Command execution task panicked: {e}")));

    let ack_payload = match &result {
        Ok(()) => serde_json::json!({ "commandId": request.command_id, "success": true }),
        Err(e) => serde_json::json!({ "commandId": request.command_id, "success": false, "error": e }),
    };

    if let Err(e) = result {
        error!("Command {command_type_for_log:?} failed: {e}");
    } else {
        info!("Command {command_type_for_log:?} executed successfully");
    }

    if let Err(e) = client.emit("command:ack", ack_payload).await {
        error!("Failed to send command:ack: {e}");
        force_reconnect.notify_one();
    }
}

/// Handles an incoming process:list:request from the server, replying with
/// process:list:response. Same plain-event-plus-reply shape as commands,
/// for the same reason: this crate can't respond to a server-initiated ack.
async fn handle_process_list_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Payload::Text(values) = payload else {
        error!("process:list:request payload was not the expected Text variant");
        return;
    };

    let Some(first) = values.first() else {
        error!("process:list:request payload was empty");
        return;
    };

    let request: ProcessListRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse process:list:request payload: {e}");
            return;
        }
    };

    info!("Listing processes (request id: {})", request.request_id);

    // Enumerating processes and sampling CPU% blocks the thread for the
    // sample interval - keep it off the async runtime's worker threads.
    let processes = tokio::task::spawn_blocking(processes::list_processes)
        .await
        .unwrap_or_else(|e| {
            error!("Process listing task panicked: {e}");
            Vec::new()
        });

    let response_payload = serde_json::json!({
        "requestId": request.request_id,
        "processes": processes,
    });

    if let Err(e) = client.emit("process:list:response", response_payload).await {
        error!("Failed to send process:list:response: {e}");
        force_reconnect.notify_one();
    }
}

/// The first JSON value of a text payload, parsed as `T`.
fn parse_request<T: serde::de::DeserializeOwned>(payload: Payload, what: &str) -> Option<T> {
    let Payload::Text(values) = payload else {
        error!("{what} payload was not the expected Text variant");
        return None;
    };
    let first = values.first()?;
    match serde_json::from_value(first.clone()) {
        Ok(request) => Some(request),
        Err(e) => {
            error!("Failed to parse {what} payload: {e}");
            None
        }
    }
}

/// script:request -> script:response. Runs only if this laptop opted in; a
/// laptop that did not answers "refused" so the console does not wait.
async fn handle_script_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>, allow_scripts: bool) {
    let Some(request) = parse_request::<crate::script_runner::ScriptRequest>(payload, "script:request") else {
        return;
    };
    info!("Script run requested (allowed: {allow_scripts})");

    let result = crate::script_runner::run(&request, allow_scripts).await;
    let mut response = serde_json::to_value(&result).unwrap_or_else(|_| serde_json::json!({ "status": "failed", "output": "" }));
    response["requestId"] = serde_json::Value::String(request.request_id.clone());

    if let Err(e) = client.emit("script:response", response).await {
        error!("Failed to send script:response: {e}");
        force_reconnect.notify_one();
    }
}

/// update:request -> update:response. The response only says whether the
/// update was verified and handed to the swap script; the service restarts
/// moments later and reconnects reporting the new version.
async fn handle_update_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>, server_url: String) {
    let Some(request) = parse_request::<crate::update::UpdateRequest>(payload, "update:request") else {
        return;
    };

    let response = match crate::update::apply(&request, &server_url).await {
        Ok(version) => serde_json::json!({ "requestId": request.request_id, "success": true, "version": version }),
        Err(error) => {
            error!("Update refused or failed: {error}");
            serde_json::json!({ "requestId": request.request_id, "success": false, "error": error })
        }
    };

    if let Err(e) = client.emit("update:response", response).await {
        error!("Failed to send update:response: {e}");
        force_reconnect.notify_one();
    }
}

/// services:list:request -> services:list:response. A failed listing is
/// answered with an error rather than silence, so the console doesn't wait.
async fn handle_services_list_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Some(request) = parse_request::<ServicesListRequest>(payload, "services:list:request") else {
        return;
    };

    let response = match win_services::list().await {
        Some(services) => serde_json::json!({ "requestId": request.request_id, "services": services }),
        None => serde_json::json!({ "requestId": request.request_id, "error": "Could not list the services" }),
    };

    if let Err(e) = client.emit("services:list:response", response).await {
        error!("Failed to send services:list:response: {e}");
        force_reconnect.notify_one();
    }
}

/// services:control:request -> services:control:response.
async fn handle_service_control_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Some(request) = parse_request::<ServiceControlRequest>(payload, "services:control:request") else {
        return;
    };

    let outcome = win_services::control(&request.name, &request.action).await;
    let response = serde_json::json!({
        "requestId": request.request_id,
        "success": outcome.success,
        "error": outcome.error,
        "state": outcome.state,
    });

    if let Err(e) = client.emit("services:control:response", response).await {
        error!("Failed to send services:control:response: {e}");
        force_reconnect.notify_one();
    }
}

/// eventlog:request -> eventlog:response. Read-only; a failure is answered
/// with an error so the console does not wait.
async fn handle_eventlog_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Some(request) = parse_request::<EventLogRequest>(payload, "eventlog:request") else {
        return;
    };

    let response = match win_eventlog::read(&request).await {
        Ok(events) => serde_json::json!({ "requestId": request.request_id, "events": events }),
        Err(error) => serde_json::json!({ "requestId": request.request_id, "error": error }),
    };

    if let Err(e) = client.emit("eventlog:response", response).await {
        error!("Failed to send eventlog:response: {e}");
        force_reconnect.notify_one();
    }
}

/// Handles an incoming metrics:request from the server, replying with
/// metrics:response. Same plain-event-plus-reply shape as commands and
/// processes, for the same reason: this crate can't respond to a
/// server-initiated ack.
async fn handle_metrics_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Payload::Text(values) = payload else {
        error!("metrics:request payload was not the expected Text variant");
        return;
    };

    let Some(first) = values.first() else {
        error!("metrics:request payload was empty");
        return;
    };

    let request: MetricsRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse metrics:request payload: {e}");
            return;
        }
    };

    info!("Collecting system metrics (request id: {})", request.request_id);

    // CPU%/network sampling blocks the thread for SAMPLE_INTERVAL, and the
    // ping is a blocking Win32 call with its own timeout - keep all of it
    // off the async runtime's worker threads.
    let metrics = tokio::task::spawn_blocking(metrics::collect_metrics).await.ok();

    let Some(metrics) = metrics else {
        error!("Metrics collection task panicked");
        return;
    };

    let response_payload = serde_json::json!({
        "requestId": request.request_id,
        "metrics": metrics,
    });

    if let Err(e) = client.emit("metrics:response", response_payload).await {
        error!("Failed to send metrics:response: {e}");
        force_reconnect.notify_one();
    }
}

/// Handles an incoming files:list:request, replying with either
/// files:list:response (success) or files:list:error (any failure,
/// including a rejected path) - the server needs a definite completion of
/// the pending request either way, or it would sit until the timeout fires.
async fn handle_files_list_request(payload: Payload, client: Client, browse_root: PathBuf, force_reconnect: Arc<Notify>) {
    let Payload::Text(values) = payload else {
        error!("files:list:request payload was not the expected Text variant");
        return;
    };

    let Some(first) = values.first() else {
        error!("files:list:request payload was empty");
        return;
    };

    let request: FileListRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse files:list:request payload: {e}");
            return;
        }
    };

    info!("Listing directory '{}' (request id: {})", request.path, request.request_id);

    let path = request.path.clone();
    let result = tokio::task::spawn_blocking(move || files::list_directory(&browse_root, &path))
        .await
        .unwrap_or_else(|e| Err(format!("Directory listing task panicked: {e}")));

    match result {
        Ok(entries) => {
            let payload = serde_json::json!({ "requestId": request.request_id, "entries": entries });
            if let Err(e) = client.emit("files:list:response", payload).await {
                error!("Failed to send files:list:response: {e}");
                force_reconnect.notify_one();
            }
        }
        Err(message) => {
            error!("Directory listing failed for '{}': {message}", request.path);
            let payload = serde_json::json!({ "requestId": request.request_id, "error": message });
            if let Err(e) = client.emit("files:list:error", payload).await {
                error!("Failed to send files:list:error: {e}");
                force_reconnect.notify_one();
            }
        }
    }
}

const DOWNLOAD_CHUNK_SIZE: usize = 64 * 1024;

/// Handles an incoming files:download:request by streaming the file back
/// as a sequence of files:download:chunk binary events, followed by
/// exactly one files:download:complete or files:download:error. Reading is
/// done on a blocking thread and handed to this async task over a bounded
/// channel, so a slow network send applies backpressure to the file reads
/// instead of the whole file being buffered in memory up front.
async fn handle_files_download_request(
    payload: Payload,
    client: Client,
    browse_root: PathBuf,
    force_reconnect: Arc<Notify>,
) {
    let Payload::Text(values) = payload else {
        error!("files:download:request payload was not the expected Text variant");
        return;
    };

    let Some(first) = values.first() else {
        error!("files:download:request payload was empty");
        return;
    };

    let request: FileDownloadRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse files:download:request payload: {e}");
            return;
        }
    };

    info!("Starting download of '{}' (request id: {})", request.path, request.request_id);

    let resolved = {
        let browse_root = browse_root.clone();
        let path = request.path.clone();
        tokio::task::spawn_blocking(move || files::resolve_and_open_download(&browse_root, &path)).await
    };

    let mut file = match resolved.unwrap_or_else(|e| Err(format!("Path resolution task panicked: {e}"))) {
        Ok(file) => file,
        Err(message) => {
            error!("Download rejected for '{}': {message}", request.path);
            send_download_error(&client, &request.request_id, &message, &force_reconnect).await;
            return;
        }
    };

    let (tx, mut rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, String>>(4);

    tokio::task::spawn_blocking(move || {
        use std::io::Read;

        let mut buffer = vec![0u8; DOWNLOAD_CHUNK_SIZE];
        loop {
            match file.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.blocking_send(Ok(buffer[..n].to_vec())).is_err() {
                        // Receiver dropped - the async side already gave up
                        // (e.g. the socket died), no point reading further.
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.blocking_send(Err(format!("Read error: {e}")));
                    break;
                }
            }
        }
    });

    while let Some(chunk) = rx.recv().await {
        match chunk {
            Ok(bytes) => {
                // emit() can only carry a single Payload, and Payload has
                // no variant mixing text with binary - the requestId is
                // prefixed onto the binary chunk itself instead (a UUID's
                // string form is always exactly 36 ASCII bytes, so the
                // server can slice a fixed-width prefix back off).
                let mut framed = Vec::with_capacity(36 + bytes.len());
                framed.extend_from_slice(request.request_id.as_bytes());
                framed.extend_from_slice(&bytes);

                if let Err(e) = client.emit("files:download:chunk", framed).await {
                    error!("Failed to send files:download:chunk: {e}");
                    force_reconnect.notify_one();
                    return;
                }
            }
            Err(message) => {
                error!("Download failed for '{}': {message}", request.path);
                send_download_error(&client, &request.request_id, &message, &force_reconnect).await;
                return;
            }
        }
    }

    let payload = serde_json::json!({ "requestId": request.request_id });
    if let Err(e) = client.emit("files:download:complete", payload).await {
        error!("Failed to send files:download:complete: {e}");
        force_reconnect.notify_one();
    }
}

async fn send_download_error(client: &Client, request_id: &str, message: &str, force_reconnect: &Notify) {
    let payload = serde_json::json!({ "requestId": request_id, "error": message });
    if let Err(e) = client.emit("files:download:error", payload).await {
        error!("Failed to send files:download:error: {e}");
        force_reconnect.notify_one();
    }
}

/// Handles an incoming screenshot:request by capturing the full virtual
/// screen (via the per-session helper, since this service has no
/// interactive desktop of its own - see screenshot/mod.rs) and replying
/// with either a binary screenshot:response or a screenshot:error. A single
/// capture is small enough (typically a few hundred KB to a few MB PNG)
/// that, unlike file downloads, it doesn't need chunked streaming - one
/// binary emit, requestId-prefixed the same way download chunks are.
async fn handle_screenshot_request(payload: Payload, client: Client, force_reconnect: Arc<Notify>) {
    let Payload::Text(values) = payload else {
        error!("screenshot:request payload was not the expected Text variant");
        return;
    };

    let Some(first) = values.first() else {
        error!("screenshot:request payload was empty");
        return;
    };

    let request: ScreenshotRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse screenshot:request payload: {e}");
            return;
        }
    };

    info!("Capturing screenshot (request id: {})", request.request_id);

    // GDI capture happens in the helper process (over the named pipe), but
    // the pipe I/O this side does to reach it is itself blocking - keep it
    // off the async runtime's worker threads like every other Win32/blocking
    // call in this file.
    let result = tokio::task::spawn_blocking(screenshot::capture_screenshot)
        .await
        .unwrap_or_else(|e| Err(format!("Screenshot capture task panicked: {e}")));

    match result {
        Ok(png_bytes) => {
            let mut framed = Vec::with_capacity(36 + png_bytes.len());
            framed.extend_from_slice(request.request_id.as_bytes());
            framed.extend_from_slice(&png_bytes);

            if let Err(e) = client.emit("screenshot:response", framed).await {
                error!("Failed to send screenshot:response: {e}");
                force_reconnect.notify_one();
            }
        }
        Err(message) => {
            error!("Screenshot capture failed: {message}");
            let error_payload = serde_json::json!({ "requestId": request.request_id, "error": message });
            if let Err(e) = client.emit("screenshot:error", error_payload).await {
                error!("Failed to send screenshot:error: {e}");
                force_reconnect.notify_one();
            }
        }
    }
}

/// The first value of a text event, as `T`. Logs and returns None otherwise.
fn parse_payload<T: serde::de::DeserializeOwned>(event: &str, payload: Payload) -> Option<T> {
    let Payload::Text(values) = payload else {
        error!("{event} payload was not the expected Text variant");
        return None;
    };
    let first = values.into_iter().next()?;
    serde_json::from_value(first).map_err(|e| error!("Failed to parse {event} payload: {e}")).ok()
}

/// Has the helper answer a viewer's video offer and sends the answer back.
async fn handle_video_offer(offer: VideoOffer, client: Client, force_reconnect: Arc<Notify>) {
    let view_id = offer.view_id.clone();
    let reply = match live_video::answer(offer).await {
        Ok(sdp) => serde_json::json!({ "viewId": view_id, "sdp": sdp }),
        Err(message) => {
            warn!("Live video could not start (view {view_id}): {message}");
            serde_json::json!({ "viewId": view_id, "error": message })
        }
    };
    if let Err(e) = client.emit("video:answer", reply).await {
        error!("Failed to send video:answer: {e}");
        live_video::stop(&view_id);
        force_reconnect.notify_one();
    }
}

/// Cancels the active live-view session (if any) by notifying its loop to
/// exit. Safe to call when nothing is streaming.
fn cancel_active_stream(active_stream: &ActiveStream) {
    if let Ok(mut guard) = active_stream.lock() {
        if let Some(cancel) = guard.take() {
            cancel.notify_one();
        }
    }
}

/// Starts a live-view session: begins emitting downscaled JPEG frames on an
/// interval until stream:stop (or a disconnect) cancels it. A second
/// stream:start supersedes any current session rather than running two in
/// parallel.
async fn handle_stream_start(payload: Payload, client: Client, force_reconnect: Arc<Notify>, active_stream: ActiveStream) {
    let Payload::Text(values) = payload else {
        error!("stream:start payload was not the expected Text variant");
        return;
    };
    let Some(first) = values.first() else {
        error!("stream:start payload was empty");
        return;
    };
    let request: StreamStartRequest = match serde_json::from_value(first.clone()) {
        Ok(r) => r,
        Err(e) => {
            error!("Failed to parse stream:start payload: {e}");
            return;
        }
    };

    let max_width = request.max_width.unwrap_or(DEFAULT_STREAM_MAX_WIDTH);
    let quality = request.quality.unwrap_or(DEFAULT_STREAM_QUALITY).clamp(1, 100);
    let interval = Duration::from_millis(request.interval_ms.unwrap_or(DEFAULT_STREAM_INTERVAL_MS).max(100));
    let session_id = request.session_id;

    info!("Starting live view stream (session {session_id}, {max_width}px q{quality} every {interval:?})");

    // Supersede any existing session, then register this one's canceller.
    let cancel = Arc::new(Notify::new());
    {
        let mut guard = match active_stream.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if let Some(previous) = guard.replace(cancel.clone()) {
            previous.notify_one();
        }
    }

    tokio::spawn(stream_loop(
        client,
        force_reconnect,
        active_stream,
        session_id,
        max_width,
        quality,
        interval,
        cancel,
    ));
}

#[derive(Debug, serde::Deserialize)]
struct AnnotationUpdate {
    shapes: Vec<crate::helper_ipc::WireShape>,
}

/// Forwards remote-viewer annotation shapes to the per-session helper's
/// display-only overlay. Parsing + the blocking pipe write run off the
/// async worker threads.
fn handle_annotation_update(payload: Payload) {
    let Payload::Text(values) = payload else {
        error!("annotation:update payload was not the expected Text variant");
        return;
    };
    let Some(first) = values.first() else { return };
    let update: AnnotationUpdate = match serde_json::from_value(first.clone()) {
        Ok(u) => u,
        Err(e) => {
            error!("Failed to parse annotation:update payload: {e}");
            return;
        }
    };
    tokio::task::spawn_blocking(move || crate::annotation::send_shapes(update.shapes));
}

fn handle_stream_stop(payload: Payload, active_stream: &ActiveStream) {
    // A stop with no/empty session id just cancels whatever is active.
    if let Payload::Text(values) = &payload {
        if let Some(first) = values.first() {
            if let Ok(req) = serde_json::from_value::<StreamStopRequest>(first.clone()) {
                info!("Stopping live view stream (session {:?})", req.session_id);
            }
        }
    }
    cancel_active_stream(active_stream);
}

/// The per-session frame loop. Captures a frame, emits it, waits the
/// interval (or exits early on cancellation), repeat. Each frame is a
/// binary emit prefixed with the 36-byte session id so the server can
/// correlate and drop stale frames. A failed emit forces a reconnect and
/// ends the loop (the socket is likely dead); a failed *capture* is logged
/// and skipped rather than ending the stream, since it may be transient
/// (e.g. the helper's session briefly locked).
#[allow(clippy::too_many_arguments)]
async fn stream_loop(
    client: Client,
    force_reconnect: Arc<Notify>,
    active_stream: ActiveStream,
    session_id: String,
    max_width: u32,
    quality: u8,
    interval: Duration,
    cancel: Arc<Notify>,
) {
    loop {
        // Capture off the async worker threads (blocking pipe + GDI), same
        // as the one-shot screenshot path.
        let frame = tokio::task::spawn_blocking(move || screenshot::capture_stream_frame(max_width, quality))
            .await
            .unwrap_or_else(|e| Err(format!("stream frame task panicked: {e}")));

        match frame {
            Ok(jpeg_bytes) => {
                let mut framed = Vec::with_capacity(36 + jpeg_bytes.len());
                framed.extend_from_slice(session_id.as_bytes());
                framed.extend_from_slice(&jpeg_bytes);
                if let Err(e) = client.emit("stream:frame", framed).await {
                    error!("Failed to send stream:frame: {e}");
                    force_reconnect.notify_one();
                    break;
                }
            }
            Err(message) => {
                warn!("Stream frame capture failed (skipping this tick): {message}");
            }
        }

        // Wait the interval, but wake immediately on cancellation.
        tokio::select! {
            _ = cancel.notified() => break,
            _ = tokio::time::sleep(interval) => {}
        }
    }

    // Clear ourselves from the slot only if we're still the registered
    // session - a superseding stream:start may have replaced us already.
    if let Ok(mut guard) = active_stream.lock() {
        if guard.as_ref().map(|c| Arc::ptr_eq(c, &cancel)).unwrap_or(false) {
            *guard = None;
        }
    }

    info!("Live view stream loop ended (session {session_id})");
}
