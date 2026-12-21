//! Windows services: list them, and start, stop or restart one. Done through
//! PowerShell's service cmdlets, which handle waiting for the service to
//! reach its new state and report why when it can't.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tracing::{info, warn};

/// The agent's own service: stopping it from the console would cut the
/// connection the request came in on, with nobody able to start it again.
const OWN_SERVICE: &str = "SentinelAgent";
const LIST_TIMEOUT: Duration = Duration::from_secs(30);
/// Stopping a service can take a while; the backend waits a little longer.
const CONTROL_TIMEOUT: Duration = Duration::from_secs(60);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Deserialize)]
pub struct ServicesListRequest {
    #[serde(rename = "requestId")]
    pub request_id: String,
}

#[derive(Debug, Deserialize)]
pub struct ServiceControlRequest {
    #[serde(rename = "requestId")]
    pub request_id: String,
    pub name: String,
    pub action: String,
}

#[derive(Debug, Serialize)]
pub struct ControlOutcome {
    pub success: bool,
    pub error: Option<String>,
    pub state: Option<String>,
}

/// Service names Windows allows are far wider than this, but nothing the
/// console shows falls outside it, and a narrow rule keeps the name safe to
/// hand to a command line.
pub fn valid_service_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 256
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | '$' | '@'))
}

async fn powershell(script: &str, limit: Duration) -> Result<String, String> {
    let mut command = tokio::process::Command::new("powershell.exe");
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true);

    match tokio::time::timeout(limit, command.output()).await {
        Ok(Ok(output)) => {
            let stdout = String::from_utf8_lossy(&output.stdout).trim().trim_start_matches('\u{feff}').to_string();
            if output.status.success() {
                Ok(stdout)
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr);
                Err(first_line(if stderr.trim().is_empty() { &stdout } else { &stderr }))
            }
        }
        Ok(Err(e)) => Err(format!("Could not run PowerShell: {e}")),
        Err(_) => Err("The service did not respond in time".to_string()),
    }
}

fn first_line(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or("").trim();
    line.chars().take(300).collect()
}

/// Every service: name, display name, state and start type.
pub async fn list() -> Option<Value> {
    let script = "$ErrorActionPreference = 'SilentlyContinue'; \
        @(Get-Service | ForEach-Object { @{ name = $_.Name; displayName = $_.DisplayName; state = [string]$_.Status; startType = [string]$_.StartType } }) \
        | ConvertTo-Json -Compress -Depth 3";
    match powershell(script, LIST_TIMEOUT).await {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(value) if value.is_array() => Some(value),
            // One service alone comes back as a bare object.
            Ok(value) if value.is_object() => Some(Value::Array(vec![value])),
            _ => {
                warn!("Service list was not valid JSON");
                None
            }
        },
        Err(e) => {
            warn!("Could not list services: {e}");
            None
        }
    }
}

/// Starts, stops or restarts one service.
pub async fn control(name: &str, action: &str) -> ControlOutcome {
    let failure = |error: &str| ControlOutcome { success: false, error: Some(error.to_string()), state: None };

    if !valid_service_name(name) {
        return failure("Not a valid service name");
    }
    if name.eq_ignore_ascii_case(OWN_SERVICE) {
        return failure("The Sentinel agent can't stop or restart itself from the console");
    }
    let cmdlet = match action {
        "start" => "Start-Service",
        "stop" => "Stop-Service",
        "restart" => "Restart-Service",
        _ => return failure("Unknown action"),
    };

    info!("{action} service {name}");
    // The name was checked above and is quoted; it holds no quote or space.
    let script = format!(
        "$ErrorActionPreference = 'Stop'; try {{ {cmdlet} -Name '{name}'; (Get-Service -Name '{name}').Status }} \
         catch {{ [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}"
    );
    match powershell(&script, CONTROL_TIMEOUT).await {
        Ok(state) => ControlOutcome { success: true, error: None, state: Some(first_line(&state)) },
        Err(error) => ControlOutcome { success: false, error: Some(error), state: None },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_ordinary_service_names() {
        for name in ["Spooler", "wuauserv", "MSSQL$SQLEXPRESS", "Dnscache", "vm.host-1", "CDPUserSvc_1a2b3"] {
            assert!(valid_service_name(name), "{name}");
        }
    }

    #[test]
    fn refuses_anything_that_could_break_out_of_the_command() {
        for name in ["", "a b", "x'; calc; '", "a\"b", "a;b", "a|b", "a`b", "$(calc)", &"x".repeat(257)] {
            assert!(!valid_service_name(name), "{name}");
        }
    }

    #[tokio::test]
    async fn will_not_touch_its_own_service() {
        assert!(!control("SentinelAgent", "stop").await.success);
        assert!(!control("sentinelagent", "restart").await.success);
    }

    #[tokio::test]
    async fn refuses_unknown_actions_and_bad_names() {
        assert!(!control("Spooler", "delete").await.success);
        assert!(!control("a b", "start").await.success);
    }
}
