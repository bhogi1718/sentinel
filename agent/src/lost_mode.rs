//! Lost mode. While a laptop is marked missing, the agent keeps it locked
//! and puts a message with contact details in front of whoever uses it.
//!
//! The state is written to disk, so it survives a reboot and an offline
//! laptop: the console may mark a laptop missing while it is switched off,
//! and the next time it connects the backend tells it. Clearing it also goes
//! through the console. There is no way to clear it from the laptop itself,
//! short of removing the service as an administrator.
//!
//! This is a deterrent and a way to be found, not a security boundary: it
//! locks the session and shows a message; it does not wipe or encrypt.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

const MAX_MESSAGE: usize = 300;
const MAX_CONTACT: usize = 120;
/// Lock again this often while lost.
const RELOCK_EVERY: Duration = Duration::from_secs(5 * 60);
/// Show the message again after this many re-locks (so about every 30 minutes).
const MESSAGE_EVERY_N_LOCKS: u32 = 6;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LostState {
    pub active: bool,
    pub message: String,
    pub contact: String,
    /// Also report where the laptop is while it is missing (needs the
    /// laptop's own allow_location).
    #[serde(default)]
    pub track_location: bool,
}

#[derive(Debug, Deserialize)]
pub struct LostRequest {
    pub active: bool,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub contact: String,
    #[serde(default, rename = "trackLocation")]
    pub track_location: bool,
}

/// Text that came over the wire ends up on a screen: drop control
/// characters and keep it short.
pub fn sanitize(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect::<String>().trim().to_string()
}

pub fn display_text(state: &LostState) -> String {
    let mut text = String::from("This laptop has been reported lost or stolen.");
    if !state.message.is_empty() {
        text.push_str("\n\n");
        text.push_str(&state.message);
    }
    if !state.contact.is_empty() {
        text.push_str("\n\nPlease get in touch: ");
        text.push_str(&state.contact);
    }
    text
}

fn state_path() -> Option<PathBuf> {
    Some(std::env::current_exe().ok()?.parent()?.join("lost-mode.json"))
}

pub fn load() -> LostState {
    state_path()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save(state: &LostState) {
    let Some(path) = state_path() else { return };
    let written = if state.active {
        serde_json::to_string(state).map_err(|e| e.to_string()).and_then(|json| std::fs::write(&path, json).map_err(|e| e.to_string()))
    } else {
        match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    };
    if let Err(e) = written {
        error!("Could not save the lost-mode state: {e}");
    }
}

/// Handles `lost:set`: remember it, and enforce it right away.
pub fn apply(request: LostRequest, wake: &Notify) -> LostState {
    let state = LostState {
        active: request.active,
        message: sanitize(&request.message, MAX_MESSAGE),
        contact: sanitize(&request.contact, MAX_CONTACT),
        track_location: request.active && request.track_location,
    };
    save(&state);
    if state.active {
        warn!("Lost mode is on");
    } else {
        info!("Lost mode is off");
    }
    wake.notify_one();
    crate::location::WAKE.notify_one();
    state
}

pub static WAKE: std::sync::LazyLock<Arc<Notify>> = std::sync::LazyLock::new(|| Arc::new(Notify::new()));

fn show_message(state: &LostState) {
    use windows::core::PCWSTR;
    use windows::Win32::System::RemoteDesktop::{WTSGetActiveConsoleSessionId, WTSSendMessageW};
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MB_SYSTEMMODAL, MB_TOPMOST, MESSAGEBOX_RESULT};

    let title: Vec<u16> = "Lost laptop".encode_utf16().collect();
    let body: Vec<u16> = display_text(state).encode_utf16().collect();
    // SAFETY: both buffers outlive the call; lengths are in bytes, as the API wants.
    unsafe {
        let session = WTSGetActiveConsoleSessionId();
        if session == 0xFFFF_FFFF {
            return;
        }
        let mut response = MESSAGEBOX_RESULT(0);
        let sent = WTSSendMessageW(
            None,
            session,
            PCWSTR(title.as_ptr()),
            (title.len() * 2) as u32,
            PCWSTR(body.as_ptr()),
            (body.len() * 2) as u32,
            MB_OK | MB_ICONWARNING | MB_SYSTEMMODAL | MB_TOPMOST | MB_SETFOREGROUND,
            0,
            &mut response,
            false,
        );
        if let Err(e) = sent {
            warn!("Could not show the lost-mode message: {e}");
        }
    }
}

fn lock() {
    if let Err(e) = crate::commands::executor::lock::lock_workstation() {
        warn!("Lost mode could not lock the screen: {e}");
    }
}

/// Keeps a lost laptop locked, with its message shown, until cleared.
pub async fn run(shutdown: CancellationToken) {
    let mut locks_since_message = MESSAGE_EVERY_N_LOCKS;
    let mut was_active = false;
    loop {
        let state = load();
        if state.active {
            if !was_active {
                locks_since_message = MESSAGE_EVERY_N_LOCKS;
            }
            let shown = state.clone();
            let show = locks_since_message >= MESSAGE_EVERY_N_LOCKS;
            let _ = tokio::task::spawn_blocking(move || {
                if show {
                    show_message(&shown);
                }
                lock();
            })
            .await;
            locks_since_message = if show { 1 } else { locks_since_message + 1 };
        }
        was_active = state.active;

        tokio::select! {
            () = shutdown.cancelled() => return,
            () = WAKE.notified() => {},
            () = tokio::time::sleep(RELOCK_EVERY) => {},
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_from_the_wire_is_cleaned_and_capped() {
        assert_eq!(sanitize("  hello\u{0007}\u{001b}[31m world  ", 100), "hello[31m world");
        assert_eq!(sanitize(&"x".repeat(500), 300).len(), 300);
        assert_eq!(sanitize("line one\nline two", 100), "line one\nline two");
    }

    #[test]
    fn the_message_tells_a_finder_what_to_do() {
        let state = LostState { active: true, message: "Reward offered.".into(), contact: "ada@example.com".into(), track_location: false };
        let text = display_text(&state);
        assert!(text.contains("lost or stolen"));
        assert!(text.contains("Reward offered."));
        assert!(text.contains("ada@example.com"));
    }

    #[test]
    fn an_empty_message_still_says_it_is_lost() {
        let text = display_text(&LostState { active: true, ..Default::default() });
        assert_eq!(text, "This laptop has been reported lost or stolen.");
    }

    #[test]
    fn state_round_trips_through_json_and_defaults_to_off() {
        let state = LostState { active: true, message: "m".into(), contact: "c".into(), track_location: true };
        let back: LostState = serde_json::from_str(&serde_json::to_string(&state).unwrap()).unwrap();
        assert_eq!(back, state);
        assert!(!LostState::default().active);
        assert!(serde_json::from_str::<LostState>("garbage").is_err());
    }
}
