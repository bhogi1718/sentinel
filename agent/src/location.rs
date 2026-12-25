//! Reports where a missing laptop is.
//!
//! Only while the console has the laptop marked missing, and the person who
//! marked it asked for location, and this laptop's own `agent.toml` says
//! `allow_location = true`. In any other case nothing is read and nothing is
//! sent. The position comes from the per-user helper (see geolocation.rs),
//! because Windows location is a per-user permission.

use std::sync::{Arc, LazyLock};
use std::time::Duration;

use serde_json::json;
use tokio::sync::{watch, Notify};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use crate::helper_ipc::{run_with_timeout, write_request, HelperRequest, LocationResponse, PIPE_NAME};
use crate::socket_client::ConnectedClient;

/// How often a fix is taken and reported while missing.
const REPORT_EVERY: Duration = Duration::from_secs(2 * 60);
/// Windows can take several seconds to find a position.
const HELPER_TIMEOUT: Duration = Duration::from_secs(40);

/// Wakes the loop when lost mode changes, so a fix is sent straight away.
pub static WAKE: LazyLock<Arc<Notify>> = LazyLock::new(|| Arc::new(Notify::new()));

fn ask_helper() -> Result<LocationResponse, String> {
    let mut pipe = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(PIPE_NAME)
        .map_err(|e| format!("The helper is not running for a signed-in user ({e})"))?;
    write_request(&mut pipe, &HelperRequest::Location).map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    std::io::Read::read_to_end(&mut pipe, &mut buf).map_err(|e| e.to_string())?;
    serde_json::from_slice(&buf).map_err(|e| format!("Unreadable answer from the helper: {e}"))
}

/// The message the console shows, or None when the answer is a usable fix.
pub fn problem(response: &LocationResponse) -> Option<String> {
    if let Some(error) = &response.error {
        return Some(error.clone());
    }
    let valid = (-90.0..=90.0).contains(&response.latitude) && (-180.0..=180.0).contains(&response.longitude);
    // 0,0 is what an unfilled answer looks like.
    if !valid || (response.latitude == 0.0 && response.longitude == 0.0) {
        return Some("Windows returned no usable position".to_string());
    }
    None
}

pub fn report_payload(response: &LocationResponse) -> serde_json::Value {
    match problem(response) {
        Some(error) => json!({ "error": error }),
        None => json!({
            "latitude": response.latitude,
            "longitude": response.longitude,
            "accuracyMeters": response.accuracy_m.round(),
            "source": response.source,
        }),
    }
}

/// True when a fix should be taken now.
pub fn wanted(allowed: bool, state: &crate::lost_mode::LostState) -> bool {
    allowed && state.active && state.track_location
}

pub async fn run(mut client_rx: watch::Receiver<Option<ConnectedClient>>, allowed: bool, shutdown: CancellationToken) {
    loop {
        let state = crate::lost_mode::load();
        if wanted(allowed, &state) {
            let connected = client_rx.borrow().clone();
            if let Some((client, force_reconnect)) = connected {
                let answer = tokio::task::spawn_blocking(|| run_with_timeout(HELPER_TIMEOUT, ask_helper)).await.ok().flatten();
                let response = match answer {
                    Some(Ok(response)) => response,
                    Some(Err(e)) => LocationResponse { error: Some(e), ..Default::default() },
                    None => LocationResponse { error: Some("Timed out waiting for Windows to find a position".to_string()), ..Default::default() },
                };
                if let Some(problem) = problem(&response) {
                    warn!("No location this time: {problem}");
                }
                match client.emit("location:report", report_payload(&response)).await {
                    Ok(()) => info!("Reported the laptop's location"),
                    Err(e) => {
                        error!("Failed to send location:report: {e}");
                        force_reconnect.notify_one();
                    }
                }
            }
        }

        tokio::select! {
            () = shutdown.cancelled() => return,
            () = WAKE.notified() => {},
            changed = client_rx.changed() => if changed.is_err() { return },
            () = tokio::time::sleep(REPORT_EVERY) => {},
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lost_mode::LostState;

    fn fix(lat: f64, lon: f64) -> LocationResponse {
        LocationResponse { error: None, latitude: lat, longitude: lon, accuracy_m: 139.4, source: "WiFi".into() }
    }

    #[test]
    fn nothing_is_read_unless_allowed_missing_and_asked_for() {
        let on = LostState { active: true, track_location: true, ..Default::default() };
        assert!(wanted(true, &on));
        assert!(!wanted(false, &on), "the laptop's own setting is off");
        assert!(!wanted(true, &LostState { track_location: false, ..on.clone() }), "location was not asked for");
        assert!(!wanted(true, &LostState { active: false, ..on }), "the laptop is not marked missing");
    }

    #[test]
    fn a_good_fix_becomes_a_report_with_rounded_accuracy() {
        let payload = report_payload(&fix(51.5, -0.12));
        assert_eq!(payload["latitude"], 51.5);
        assert_eq!(payload["longitude"], -0.12);
        assert_eq!(payload["accuracyMeters"], 139.0);
        assert_eq!(payload["source"], "WiFi");
        assert!(payload.get("error").is_none());
    }

    #[test]
    fn bad_answers_become_an_error_report() {
        for response in [fix(0.0, 0.0), fix(91.0, 10.0), fix(10.0, 181.0), fix(f64::NAN, 1.0)] {
            assert!(report_payload(&response).get("error").is_some(), "{response:?}");
        }
        let denied = LocationResponse { error: Some("Location access is turned off".into()), ..Default::default() };
        assert_eq!(report_payload(&denied)["error"], "Location access is turned off");
    }
}
