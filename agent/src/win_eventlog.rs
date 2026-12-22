//! Read-only view of the Windows event log. Every parameter is a fixed
//! choice or a clamped number, so nothing a user types reaches PowerShell.

use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;
use tracing::warn;

const TIMEOUT: Duration = Duration::from_secs(30);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_EVENTS: u32 = 200;
const MAX_HOURS: u32 = 24 * 7;
const MESSAGE_CHARS: u32 = 600;

#[derive(Debug, Deserialize)]
pub struct EventLogRequest {
    #[serde(rename = "requestId")]
    pub request_id: String,
    pub log: String,
    pub level: String,
    pub hours: u32,
    pub limit: u32,
}

/// Application and System only: the Security log holds sign-in records that
/// don't belong in a remote console.
fn log_name(log: &str) -> Option<&'static str> {
    match log {
        "Application" => Some("Application"),
        "System" => Some("System"),
        _ => None,
    }
}

/// Windows levels: 1 critical, 2 error, 3 warning, 4 information.
fn level_filter(level: &str) -> Option<&'static str> {
    match level {
        "all" => Some(""),
        "error" => Some("Level = @(1,2);"),
        "warning" => Some("Level = @(3);"),
        "information" => Some("Level = @(4);"),
        _ => None,
    }
}

pub fn build_script(request: &EventLogRequest) -> Result<String, String> {
    let log = log_name(&request.log).ok_or("Unknown log")?;
    let level = level_filter(&request.level).ok_or("Unknown level")?;
    let hours = request.hours.clamp(1, MAX_HOURS);
    let limit = request.limit.clamp(1, MAX_EVENTS);
    Ok(format!(
        "$ErrorActionPreference = 'SilentlyContinue'; \
         $start = (Get-Date).AddHours(-{hours}); \
         @(Get-WinEvent -FilterHashtable @{{ LogName = '{log}'; {level} StartTime = $start }} -MaxEvents {limit} \
         | ForEach-Object {{ @{{ time = $_.TimeCreated.ToUniversalTime().ToString('o'); level = [string]$_.LevelDisplayName; \
         provider = [string]$_.ProviderName; id = [int]$_.Id; \
         message = (([string]$_.Message) -replace '\\s+', ' ').Substring(0, [Math]::Min(([string]$_.Message).Length, {MESSAGE_CHARS})) }} }}) \
         | ConvertTo-Json -Compress -Depth 3"
    ))
}

pub async fn read(request: &EventLogRequest) -> Result<Value, String> {
    let script = build_script(request)?;
    let mut command = tokio::process::Command::new("powershell.exe");
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true);

    match tokio::time::timeout(TIMEOUT, command.output()).await {
        Ok(Ok(output)) if output.status.success() => {
            let text = String::from_utf8_lossy(&output.stdout).trim().trim_start_matches('\u{feff}').to_string();
            if text.is_empty() {
                return Ok(Value::Array(vec![]));
            }
            match serde_json::from_str::<Value>(&text) {
                Ok(value) if value.is_array() => Ok(value),
                Ok(value) if value.is_object() => Ok(Value::Array(vec![value])),
                _ => {
                    warn!("Event log output was not valid JSON");
                    Err("Could not read the event log".to_string())
                }
            }
        }
        Ok(Ok(_)) => Err("Could not read the event log".to_string()),
        Ok(Err(e)) => Err(format!("Could not run PowerShell: {e}")),
        Err(_) => Err("Reading the event log took too long".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(log: &str, level: &str, hours: u32, limit: u32) -> EventLogRequest {
        EventLogRequest { request_id: "x".into(), log: log.into(), level: level.into(), hours, limit }
    }

    #[test]
    fn only_application_and_system_can_be_read() {
        assert!(build_script(&request("Application", "all", 24, 50)).is_ok());
        assert!(build_script(&request("System", "error", 24, 50)).is_ok());
        assert!(build_script(&request("Security", "all", 24, 50)).is_err());
        assert!(build_script(&request("System'; calc; '", "all", 24, 50)).is_err());
    }

    #[test]
    fn unknown_levels_are_refused() {
        assert!(build_script(&request("System", "all'; calc", 24, 50)).is_err());
    }

    #[test]
    fn numbers_are_clamped() {
        let script = build_script(&request("System", "all", 99_999, 99_999)).unwrap();
        assert!(script.contains("AddHours(-168)"));
        assert!(script.contains("-MaxEvents 200"));
        let script = build_script(&request("System", "all", 0, 0)).unwrap();
        assert!(script.contains("AddHours(-1)"));
        assert!(script.contains("-MaxEvents 1"));
    }
}
