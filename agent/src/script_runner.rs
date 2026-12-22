//! Runs a PowerShell script the console sent, and reports what it printed.
//!
//! This is remote code execution as SYSTEM, so it is off unless the owner of
//! the laptop turned it on in `agent.toml` (`allow_scripts = true`, or the
//! installer's `-AllowScripts`). Nothing the backend or the console says can
//! switch it on: a laptop without the opt-in refuses every script.
//!
//! Each run has a time limit (the process is killed when it passes), and the
//! output kept is capped.

use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tokio::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DEFAULT_TIMEOUT_SECS: u64 = 120;
const MIN_TIMEOUT_SECS: u64 = 5;
const MAX_TIMEOUT_SECS: u64 = 600;
const MAX_OUTPUT_CHARS: usize = 64 * 1024;
const MAX_SCRIPT_CHARS: usize = 20_000;

#[derive(Debug, Deserialize)]
pub struct ScriptRequest {
    #[serde(rename = "requestId")]
    pub request_id: String,
    pub body: String,
    #[serde(rename = "timeoutSeconds", default)]
    pub timeout_seconds: Option<u64>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct ScriptResult {
    /// success, failed, timeout or refused.
    pub status: &'static str,
    #[serde(rename = "exitCode")]
    pub exit_code: Option<i32>,
    pub output: String,
    #[serde(rename = "durationMs")]
    pub duration_ms: u64,
}

fn refused(reason: &str) -> ScriptResult {
    ScriptResult { status: "refused", exit_code: None, output: reason.to_string(), duration_ms: 0 }
}

pub fn clamp_timeout(requested: Option<u64>) -> Duration {
    Duration::from_secs(requested.unwrap_or(DEFAULT_TIMEOUT_SECS).clamp(MIN_TIMEOUT_SECS, MAX_TIMEOUT_SECS))
}

/// Everything the script prints, errors included, in order.
fn wrap(body: &str) -> String {
    format!("$ProgressPreference = 'SilentlyContinue'\n& {{\n{body}\n}} *>&1 | Out-String -Width 200")
}

/// PowerShell's -EncodedCommand takes base64 of UTF-16LE.
pub fn encode(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn truncate(text: &str) -> String {
    let text = text.trim_start_matches('\u{feff}').trim_end();
    if text.chars().count() <= MAX_OUTPUT_CHARS {
        return text.to_string();
    }
    let kept: String = text.chars().take(MAX_OUTPUT_CHARS).collect();
    format!("{kept}\n[output cut off at {MAX_OUTPUT_CHARS} characters]")
}

pub async fn run(request: &ScriptRequest, allowed: bool) -> ScriptResult {
    if !allowed {
        return refused("This laptop has not allowed remote scripts. Set allow_scripts = true in its agent.toml (or reinstall with -AllowScripts) to turn them on.");
    }
    if request.body.trim().is_empty() || request.body.chars().count() > MAX_SCRIPT_CHARS {
        return refused("The script is empty or too long");
    }
    run_with_limit(&request.body, clamp_timeout(request.timeout_seconds)).await
}

pub async fn run_with_limit(body: &str, limit: Duration) -> ScriptResult {
    let started = Instant::now();
    let mut command = Command::new("powershell.exe");
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &encode(&wrap(body))])
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true);

    let outcome = tokio::time::timeout(limit, command.output()).await;
    let duration_ms = started.elapsed().as_millis() as u64;
    match outcome {
        Ok(Ok(output)) => {
            let mut text = String::from_utf8_lossy(&output.stdout).to_string();
            let stderr = String::from_utf8_lossy(&output.stderr);
            if !stderr.trim().is_empty() {
                text.push('\n');
                text.push_str(&stderr);
            }
            let code = output.status.code();
            ScriptResult {
                status: if output.status.success() { "success" } else { "failed" },
                exit_code: code,
                output: truncate(&text),
                duration_ms,
            }
        }
        Ok(Err(e)) => ScriptResult { status: "failed", exit_code: None, output: format!("Could not start PowerShell: {e}"), duration_ms },
        Err(_) => ScriptResult {
            status: "timeout",
            exit_code: None,
            output: format!("Stopped after {} seconds", limit.as_secs()),
            duration_ms,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(body: &str) -> ScriptRequest {
        ScriptRequest { request_id: "r".into(), body: body.into(), timeout_seconds: None }
    }

    #[tokio::test]
    async fn a_laptop_that_has_not_opted_in_refuses_everything() {
        let result = run(&request("Write-Output 'should not run'"), false).await;
        assert_eq!(result.status, "refused");
        assert!(result.output.contains("allow_scripts"));
        assert!(!result.output.contains("should not run\n"));
    }

    #[tokio::test]
    async fn empty_and_oversized_scripts_are_refused() {
        assert_eq!(run(&request("   "), true).await.status, "refused");
        assert_eq!(run(&request(&"a".repeat(MAX_SCRIPT_CHARS + 1)), true).await.status, "refused");
    }

    #[tokio::test]
    async fn a_script_runs_and_its_output_comes_back() {
        let result = run_with_limit("Write-Output 'hello from the laptop'; Write-Error 'oops' -ErrorAction Continue", Duration::from_secs(60)).await;
        assert!(result.output.contains("hello from the laptop"), "{result:?}");
        assert!(result.output.contains("oops"), "{result:?}");
    }

    #[tokio::test]
    async fn the_exit_code_decides_success() {
        assert_eq!(run_with_limit("exit 0", Duration::from_secs(60)).await.status, "success");
        let failed = run_with_limit("exit 3", Duration::from_secs(60)).await;
        assert_eq!(failed.status, "failed");
        assert_eq!(failed.exit_code, Some(3));
    }

    #[tokio::test]
    async fn a_script_that_runs_too_long_is_stopped() {
        let result = run_with_limit("Start-Sleep -Seconds 30", Duration::from_secs(2)).await;
        assert_eq!(result.status, "timeout");
        assert!(result.duration_ms < 10_000);
    }

    #[test]
    fn the_time_limit_is_kept_within_bounds() {
        assert_eq!(clamp_timeout(None), Duration::from_secs(120));
        assert_eq!(clamp_timeout(Some(1)), Duration::from_secs(5));
        assert_eq!(clamp_timeout(Some(100_000)), Duration::from_secs(600));
    }

    #[test]
    fn encoding_is_utf16_little_endian_base64() {
        // "a" is 0x61 0x00 in UTF-16LE.
        assert_eq!(encode("a"), "YQA=");
    }

    #[test]
    fn long_output_is_cut_off_and_says_so() {
        let long = "x".repeat(MAX_OUTPUT_CHARS + 500);
        let cut = truncate(&long);
        assert!(cut.contains("cut off"));
        assert!(cut.chars().count() < MAX_OUTPUT_CHARS + 100);
        assert_eq!(truncate("short\r\n"), "short");
    }
}
