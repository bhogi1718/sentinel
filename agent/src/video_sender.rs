// Live view as real video: captures the whole desktop and sends it to each
// viewer's browser over its own WebRTC connection. Runs in the per-session
// helper because only a process in the interactive session can see the
// desktop. See docs/architecture/live-view.md.
//
// Send-only by construction: the one track added is outgoing, no data
// channel is ever opened, and nothing a viewer's browser sends is read. This
// connection cannot carry input to the laptop.
//
// A view lives only as long as it is vouched for. The service sends the list
// of views that are still allowed every few seconds (`sync`); a view missing
// from it is closed, and if the lists stop coming (the service stopped or
// crashed) every view is closed after SYNC_TIMEOUT.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use libwebrtc::desktop_capturer::{CaptureError, DesktopCaptureSourceType, DesktopCapturer, DesktopCapturerOptions, DesktopFrame};
use libwebrtc::native::yuv_helper;
use libwebrtc::peer_connection_factory::native::PeerConnectionFactoryExt;
use libwebrtc::prelude::*;
use libwebrtc::video_source::native::NativeVideoSource;

use crate::helper_ipc::WireIceServer;
use crate::stream_indicator;

/// Each viewer's video is encoded separately on this laptop's processor.
pub const MAX_VIEWS: usize = 4;

const FRAMES_PER_SECOND: u32 = 30;
const START_BITRATE_BPS: u64 = 2_000_000;
/// Enough for sharp 1080p text while scrolling; a still screen uses almost
/// nothing.
const MAX_BITRATE_BPS: u64 = 6_000_000;

/// How long to collect network routes before answering. The answer carries
/// them all, so there is a single round trip; whatever was found by then is
/// used.
const GATHER_TIMEOUT: Duration = Duration::from_millis(2500);

/// Views are closed when no list of allowed views has arrived for this long.
const SYNC_TIMEOUT: Duration = Duration::from_secs(10);

struct View {
    connection: PeerConnection,
}

impl Drop for View {
    fn drop(&mut self) {
        self.connection.close();
    }
}

struct Views {
    open: HashMap<String, View>,
    last_sync: Instant,
    /// Stops the running capture thread, if there is one.
    capture: Option<Arc<AtomicBool>>,
}

struct Engine {
    factory: PeerConnectionFactory,
    /// One capture feeds every viewer.
    source: NativeVideoSource,
    views: Mutex<Views>,
}

fn engine() -> &'static Engine {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    ENGINE.get_or_init(|| Engine {
        factory: PeerConnectionFactory::default(),
        // The real size comes from each captured frame.
        source: NativeVideoSource::new(VideoResolution { width: 1920, height: 1080 }, true),
        views: Mutex::new(Views { open: HashMap::new(), last_sync: Instant::now(), capture: None }),
    })
}

fn lock(engine: &Engine) -> std::sync::MutexGuard<'_, Views> {
    engine.views.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Accepts a viewer's offer and returns the answer that starts the video.
pub async fn answer(view_id: String, offer: String, ice_servers: Vec<WireIceServer>) -> Result<String, String> {
    let engine = engine();
    {
        let mut views = lock(engine);
        if views.open.len() >= MAX_VIEWS && !views.open.contains_key(&view_id) {
            return Err(format!("This laptop is already sending video to {MAX_VIEWS} viewers"));
        }
        // Capture takes a moment to deliver its first picture, so it starts
        // now, while the connection is still being set up.
        ensure_capture(engine, &mut views);
    }

    let result = connect(engine, view_id, offer, ice_servers).await;
    if result.is_err() {
        // Ends the capture again if this was the only viewer.
        close_where("", |_, _| false);
    }
    result
}

async fn connect(engine: &'static Engine, view_id: String, offer: String, ice_servers: Vec<WireIceServer>) -> Result<String, String> {
    let mut config = RtcConfiguration::default();
    config.continual_gathering_policy = ContinualGatheringPolicy::GatherOnce;
    config.ice_servers = ice_servers
        .into_iter()
        .map(|server| IceServer {
            urls: server.urls,
            username: server.username.unwrap_or_default(),
            password: server.credential.unwrap_or_default(),
        })
        .collect();
    let connection = engine.factory.create_peer_connection(config).map_err(|e| format!("create connection: {e}"))?;
    // From here on, an early return closes the connection.
    let view = View { connection };
    let connection = &view.connection;

    let (gathered_tx, mut gathered_rx) = tokio::sync::mpsc::unbounded_channel();
    connection.on_ice_gathering_state_change(Some(Box::new(move |state| {
        if state == IceGatheringState::Complete {
            let _ = gathered_tx.send(());
        }
    })));

    let offer = SessionDescription::parse(&offer, SdpType::Offer).map_err(|e| format!("invalid offer: {e}"))?;
    connection.set_remote_description(offer).await.map_err(|e| format!("apply offer: {e}"))?;

    let track = engine.factory.create_video_track("screen", engine.source.clone());
    let sender = connection.add_track(track.into(), &["screen"]).map_err(|e| format!("add video: {e}"))?;

    let answer = connection.create_answer(AnswerOptions::default()).await.map_err(|e| format!("create answer: {e}"))?;
    connection.set_local_description(answer).await.map_err(|e| format!("apply answer: {e}"))?;

    // On a slow connection, lose frames before losing sharpness: unreadable
    // text is worse than less smooth motion.
    let mut parameters = sender.parameters();
    parameters.set_degradation_preference(DegradationPreference::MaintainResolution);
    for encoding in &mut parameters.encodings {
        encoding.max_bitrate = Some(MAX_BITRATE_BPS);
        encoding.max_framerate = Some(f64::from(FRAMES_PER_SECOND));
    }
    sender.set_parameters(parameters).map_err(|e| format!("set quality: {e}"))?;
    connection
        .set_bitrate(BitrateSettings {
            min_bitrate_bps: None,
            start_bitrate_bps: Some(START_BITRATE_BPS),
            max_bitrate_bps: Some(MAX_BITRATE_BPS),
        })
        .map_err(|e| format!("set bitrate: {e}"))?;

    let _ = tokio::time::timeout(GATHER_TIMEOUT, gathered_rx.recv()).await;
    let answer = connection.current_local_description().ok_or("no answer was produced")?.to_string();

    // A connection that fails for good frees its slot. Closing it from
    // inside its own callback could deadlock, so that happens on a task.
    let runtime = tokio::runtime::Handle::current();
    let failed_id = view_id.clone();
    connection.on_connection_state_change(Some(Box::new(move |state| {
        if matches!(state, PeerConnectionState::Failed | PeerConnectionState::Closed) {
            let id = failed_id.clone();
            runtime.spawn_blocking(move || close(&id));
        }
    })));

    let replaced = {
        let mut views = lock(engine);
        views.last_sync = Instant::now();
        let replaced = views.open.insert(view_id.clone(), view);
        // A list of allowed views that arrived meanwhile may have ended it.
        ensure_capture(engine, &mut views);
        replaced
    };
    drop(replaced);
    tracing::info!("Live video started (view {view_id})");
    Ok(answer)
}

fn ensure_capture(engine: &'static Engine, views: &mut Views) {
    if views.capture.is_none() {
        views.last_sync = Instant::now();
        views.capture = Some(start_capture(engine.source.clone()));
        tokio::spawn(expire_unvouched());
    }
}

/// Closes every view not in `allowed`, and keeps the rest alive.
pub fn sync(allowed: &[String]) {
    close_where("no longer allowed", |views, id| {
        views.last_sync = Instant::now();
        !allowed.iter().any(|a| a == id)
    });
}

fn close(view_id: &str) {
    close_where("connection ended", |_, id| id == view_id);
}

/// Closes the views `should_close` picks, and stops capturing once no view
/// is left.
fn close_where(why: &str, mut should_close: impl FnMut(&mut Views, &str) -> bool) {
    let engine = engine();
    let mut closed = Vec::new();
    {
        let mut views = lock(engine);
        let ids: Vec<String> = views.open.keys().cloned().collect();
        for id in ids {
            if should_close(&mut views, &id) {
                if let Some(view) = views.open.remove(&id) {
                    closed.push((id, view));
                }
            }
        }
        if views.open.is_empty() {
            if let Some(stop) = views.capture.take() {
                stop.store(true, Ordering::Relaxed);
            }
        }
    }
    // Connections are closed outside the lock: closing waits for WebRTC's
    // own threads.
    for (id, view) in closed {
        drop(view);
        tracing::info!("Live video stopped (view {id}): {why}");
    }
}

/// Closes every view once the lists of allowed views stop arriving. Runs
/// while anything is being sent.
async fn expire_unvouched() {
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let (capturing, silent_for) = {
            let views = lock(engine());
            (views.capture.is_some(), views.last_sync.elapsed())
        };
        if !capturing {
            return;
        }
        if silent_for > SYNC_TIMEOUT {
            let _ = tokio::task::spawn_blocking(|| close_where("the service stopped confirming it", |_, _| true)).await;
            return;
        }
    }
}

/// Starts capturing the desktop into `source` until the returned flag is set.
fn start_capture(source: NativeVideoSource) -> Arc<AtomicBool> {
    let stop = Arc::new(AtomicBool::new(false));
    let stopped = stop.clone();
    std::thread::spawn(move || {
        while !stopped.load(Ordering::Relaxed) {
            if let Err(e) = capture_until(&source, &stopped) {
                tracing::warn!("Screen capture stopped: {e}. Restarting it.");
                std::thread::sleep(Duration::from_secs(1));
            }
        }
    });
    stop
}

fn capture_until(source: &NativeVideoSource, stop: &AtomicBool) -> Result<(), String> {
    let mut options = DesktopCapturerOptions::new(DesktopCaptureSourceType::Screen);
    options.set_include_cursor(true);
    let mut capturer = DesktopCapturer::new(options).ok_or("no screen capturer is available")?;

    let started = Instant::now();
    let mut first = true;
    let failed = Arc::new(AtomicBool::new(false));
    let on_failure = failed.clone();
    let source = source.clone();
    let mut frame = VideoFrame {
        rotation: VideoRotation::VideoRotation0,
        timestamp_us: 0,
        frame_metadata: None,
        buffer: I420Buffer::new(2, 2),
    };
    // No source picked: the whole desktop, across every monitor.
    capturer.start_capture(None, move |result| match result {
        Ok(captured) => {
            if convert(&captured, &mut frame) {
                source.capture_frame(&frame);
                if std::mem::take(&mut first) {
                    let (width, height) = (captured.width(), captured.height());
                    tracing::info!("Capturing the {width}x{height} desktop, first picture after {:?}", started.elapsed());
                }
            }
        }
        // Normal while the lock screen or a UAC prompt is up: Windows
        // doesn't let an ordinary process capture those.
        Err(CaptureError::Temporary) => {}
        Err(CaptureError::Permanent) => on_failure.store(true, Ordering::Relaxed),
    });

    let interval = Duration::from_secs(1) / FRAMES_PER_SECOND;
    let mut next = Instant::now();
    while !stop.load(Ordering::Relaxed) {
        // Keeps the "being viewed" banner up for as long as video is sent.
        stream_indicator::notify_active();
        capturer.capture_frame();
        if failed.load(Ordering::Relaxed) {
            return Err("the capturer reported a permanent error".into());
        }
        next += interval;
        let now = Instant::now();
        if next > now {
            std::thread::sleep(next - now);
        } else {
            next = now;
        }
    }
    Ok(())
}

/// Copies a captured BGRA frame into `frame` in the format encoders take.
fn convert(captured: &DesktopFrame, frame: &mut VideoFrame<I420Buffer>) -> bool {
    // Encoders need even dimensions; an odd last row or column is dropped.
    let (width, height) = (captured.width() & !1, captured.height() & !1);
    if width <= 0 || height <= 0 {
        return false;
    }
    if (frame.buffer.width(), frame.buffer.height()) != (width as u32, height as u32) {
        frame.buffer = I420Buffer::new(width as u32, height as u32);
    }
    let (stride_y, stride_u, stride_v) = frame.buffer.strides();
    let (y, u, v) = frame.buffer.data_mut();
    yuv_helper::argb_to_i420(captured.data(), captured.stride(), y, stride_y, u, stride_u, v, stride_v, width, height);
    true
}
