//! Asks Windows where this laptop is. Runs in the per-user helper, because
//! location is a per-user permission and the SYSTEM service has none.
//!
//! Windows answers from Wi-Fi networks and the IP address (a few hundred
//! metres to a few kilometres), or from GPS where the machine has one. It
//! only works while Location services are on for the signed-in user.

use windows::Devices::Geolocation::{GeolocationAccessStatus, Geolocator, PositionAccuracy, PositionSource};

use crate::helper_ipc::LocationResponse;

fn source_name(source: PositionSource) -> String {
    match source {
        PositionSource::Cellular => "Cellular",
        PositionSource::Satellite => "GPS",
        PositionSource::WiFi => "Wi-Fi",
        PositionSource::IPAddress => "IP address",
        PositionSource::Obfuscated => "Approximate",
        _ => "Unknown",
    }
    .to_string()
}

/// Blocking: call from a blocking thread, never from async code.
pub fn current() -> LocationResponse {
    match read() {
        Ok(fix) => fix,
        Err(error) => LocationResponse { error: Some(error), ..LocationResponse::default() },
    }
}

fn read() -> Result<LocationResponse, String> {
    let access = Geolocator::RequestAccessAsync()
        .map_err(|e| e.message())?
        .join()
        .map_err(|e| e.message())?;
    match access {
        GeolocationAccessStatus::Allowed => {}
        GeolocationAccessStatus::Denied => return Err("Location access is turned off for this user in Windows settings".to_string()),
        _ => return Err("Windows would not say where this laptop is".to_string()),
    }

    let locator = Geolocator::new().map_err(|e| e.message())?;
    locator.SetDesiredAccuracy(PositionAccuracy::Default).map_err(|e| e.message())?;
    let position = locator
        .GetGeopositionAsync()
        .map_err(|e| e.message())?
        .join()
        .map_err(|e| e.message())?;
    let coordinate = position.Coordinate().map_err(|e| e.message())?;
    let point = coordinate.Point().map_err(|e| e.message())?.Position().map_err(|e| e.message())?;
    let source = coordinate.PositionSource().map(source_name).unwrap_or_default();

    Ok(LocationResponse {
        error: None,
        latitude: point.Latitude,
        longitude: point.Longitude,
        accuracy_m: coordinate.Accuracy().unwrap_or(0.0),
        source,
    })
}

#[cfg(test)]
mod tests {
    /// Needs Location services on for the signed-in user, so it is not part of
    /// the normal run: `cargo test --release --bin sentinel-agent-helper -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn windows_answers_with_a_usable_position() {
        let answer = super::current();
        println!("{answer:?}");
        assert!(answer.error.is_none(), "{:?}", answer.error);
        assert!((-90.0..=90.0).contains(&answer.latitude) && answer.latitude != 0.0);
        assert!((-180.0..=180.0).contains(&answer.longitude) && answer.longitude != 0.0);
    }
}
