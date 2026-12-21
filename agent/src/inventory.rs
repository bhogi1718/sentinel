//! Hardware and software inventory: what the laptop is and what is installed
//! on it. Collected through PowerShell's WMI and registry access (the same
//! sources Windows' own tools read), reported when the agent connects and
//! then once a day.

use std::time::Duration;

use serde_json::Value;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use crate::socket_client::ConnectedClient;

const REPORT_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);
const COLLECT_TIMEOUT: Duration = Duration::from_secs(90);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// A runaway answer is dropped rather than sent.
const MAX_OUTPUT_BYTES: usize = 2 * 1024 * 1024;

/// Single quotes only: the script travels as one command-line argument.
const SCRIPT: &str = r"
$ErrorActionPreference = 'SilentlyContinue'
$cs = Get-CimInstance Win32_ComputerSystem
$bios = Get-CimInstance Win32_BIOS
$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$disks = @(Get-CimInstance Win32_DiskDrive | ForEach-Object { @{ model = $_.Model; sizeBytes = [int64]$_.Size } })
$keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
$programs = @(Get-ItemProperty $keys | Where-Object { $_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName } | ForEach-Object { @{ name = [string]$_.DisplayName; version = [string]$_.DisplayVersion; publisher = [string]$_.Publisher } })
@{
  manufacturer = $cs.Manufacturer
  model = $cs.Model
  serialNumber = $bios.SerialNumber
  cpuName = $cpu.Name
  cpuCores = [int]$cpu.NumberOfCores
  memoryBytes = [int64]$cs.TotalPhysicalMemory
  osName = $os.Caption
  osVersion = $os.Version
  osBuild = $os.BuildNumber
  disks = $disks
  programs = $programs
} | ConvertTo-Json -Compress -Depth 4
";

/// Runs the collector and returns its JSON, or None if it failed.
pub async fn collect() -> Option<Value> {
    let mut command = tokio::process::Command::new("powershell.exe");
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true);

    let output = match tokio::time::timeout(COLLECT_TIMEOUT, command.output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => {
            error!("Could not run PowerShell for the inventory: {e}");
            return None;
        }
        Err(_) => {
            warn!("Inventory collection took longer than {COLLECT_TIMEOUT:?}; skipped");
            return None;
        }
    };

    parse_output(&output.stdout)
}

fn parse_output(stdout: &[u8]) -> Option<Value> {
    if stdout.len() > MAX_OUTPUT_BYTES {
        warn!("Inventory output was unexpectedly large ({} bytes); skipped", stdout.len());
        return None;
    }
    let text = String::from_utf8_lossy(stdout);
    // PowerShell may prefix a byte-order mark.
    match serde_json::from_str::<Value>(text.trim().trim_start_matches('\u{feff}')) {
        Ok(value) if value.is_object() => Some(value),
        Ok(_) => {
            warn!("Inventory output was not an object");
            None
        }
        Err(e) => {
            warn!("Inventory output was not valid JSON: {e}");
            None
        }
    }
}

/// Reports the inventory once the agent is connected and then daily.
/// Exits promptly once `shutdown` is cancelled.
pub async fn run(mut client_rx: watch::Receiver<Option<ConnectedClient>>, shutdown: CancellationToken) {
    loop {
        // Wait for a live connection.
        let connected = loop {
            if let Some(connected) = client_rx.borrow().clone() {
                break connected;
            }
            tokio::select! {
                changed = client_rx.changed() => if changed.is_err() { return },
                _ = shutdown.cancelled() => return,
            }
        };

        let inventory = tokio::select! {
            inventory = collect() => inventory,
            _ = shutdown.cancelled() => return,
        };

        if let Some(inventory) = inventory {
            let (client, force_reconnect) = connected;
            match client.emit("inventory:report", inventory).await {
                Ok(()) => info!("Reported the hardware and software inventory"),
                Err(e) => {
                    error!("Failed to send inventory:report: {e}");
                    force_reconnect.notify_one();
                }
            }
        }

        tokio::select! {
            _ = tokio::time::sleep(REPORT_INTERVAL) => {}
            _ = shutdown.cancelled() => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_an_object_with_a_byte_order_mark() {
        let out = "\u{feff}{\"model\":\"XPS\",\"programs\":[]}".as_bytes();
        assert_eq!(parse_output(out).unwrap()["model"], "XPS");
    }

    #[test]
    fn rejects_garbage_and_non_objects() {
        assert!(parse_output(b"not json").is_none());
        assert!(parse_output(b"[1,2]").is_none());
        assert!(parse_output(b"").is_none());
    }

    #[test]
    fn rejects_an_oversized_answer() {
        assert!(parse_output(&vec![b' '; MAX_OUTPUT_BYTES + 1]).is_none());
    }

    #[test]
    fn script_has_no_double_quotes() {
        assert!(!SCRIPT.contains('"'));
    }
}
