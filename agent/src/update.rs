//! Agent self-update. The console asks, the backend relays a signed manifest
//! and one-time download links, and this module decides whether to trust it.
//!
//! Trust rests on one thing: an Ed25519 signature, checked against a public
//! key compiled into this binary (`SENTINEL_UPDATE_PUBKEY` at build time).
//! The backend, GitHub and the network are not trusted for integrity: the
//! manifest must verify, every file must match the SHA-256 and size it lists,
//! and the version must be strictly newer than the running one (no downgrade).
//! A build made without the key refuses all updates.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tracing::{info, warn};

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
/// The only files an update may replace.
const ALLOWED_FILES: [&str; 2] = ["sentinel-agent.exe", "sentinel-agent-helper.exe"];
const MAX_FILE_BYTES: u64 = 400 * 1024 * 1024;

#[derive(Debug, Deserialize)]
pub struct UpdateRequest {
    #[serde(rename = "requestId")]
    pub request_id: String,
    /// The signed manifest, exactly as signed (a JSON string).
    pub manifest: String,
    /// Base64 Ed25519 signature over the manifest bytes.
    pub signature: String,
    /// One-time download link per file name.
    pub downloads: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
pub struct Manifest {
    pub version: String,
    pub files: HashMap<String, FileEntry>,
}

#[derive(Debug, Deserialize)]
pub struct FileEntry {
    pub sha256: String,
    pub size: u64,
}

/// The public key this build trusts, if it was built with one.
pub fn embedded_public_key() -> Option<&'static str> {
    option_env!("SENTINEL_UPDATE_PUBKEY").filter(|key| !key.trim().is_empty())
}

/// Checks the signature, then parses. Nothing is parsed from unsigned bytes.
pub fn verify_manifest(public_key_b64: &str, manifest: &str, signature_b64: &str) -> Result<Manifest, String> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let key_bytes: [u8; 32] = b64
        .decode(public_key_b64.trim())
        .map_err(|_| "The built-in update key is not valid base64".to_string())?
        .try_into()
        .map_err(|_| "The built-in update key has the wrong length".to_string())?;
    let key = VerifyingKey::from_bytes(&key_bytes).map_err(|_| "The built-in update key is invalid".to_string())?;

    let sig_bytes: [u8; 64] = b64
        .decode(signature_b64.trim())
        .map_err(|_| "The update signature is not valid base64".to_string())?
        .try_into()
        .map_err(|_| "The update signature has the wrong length".to_string())?;
    let signature = Signature::from_bytes(&sig_bytes);

    key.verify(manifest.as_bytes(), &signature)
        .map_err(|_| "The update's signature does not match, so it was not installed".to_string())?;

    serde_json::from_str(manifest).map_err(|e| format!("The update manifest is malformed: {e}"))
}

/// True only when `candidate` is a strictly higher version than `current`.
pub fn is_newer(current: &str, candidate: &str) -> bool {
    match (semver::Version::parse(current), semver::Version::parse(candidate)) {
        (Ok(current), Ok(candidate)) => candidate > current,
        _ => false,
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Downloads must come from the backend this agent already talks to, over
/// HTTPS (or plain HTTP only for a local development backend).
fn download_url_ok(url: &str, server_url: &str) -> bool {
    let (Ok(url), Ok(server)) = (reqwest::Url::parse(url), reqwest::Url::parse(server_url)) else {
        return false;
    };
    let same_origin = url.host_str() == server.host_str() && url.port_or_known_default() == server.port_or_known_default();
    let scheme_ok = url.scheme() == "https" || (url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1")));
    same_origin && scheme_ok
}

/// Verifies, downloads, checks and stages an update, then hands the swap to a
/// detached script (the running exes can't replace themselves). Returns the
/// version being installed. The service restarts itself shortly after.
pub async fn apply(request: &UpdateRequest, server_url: &str) -> Result<String, String> {
    let public_key = embedded_public_key().ok_or("This agent build can't verify updates, so it won't install any")?;
    let manifest = verify_manifest(public_key, &request.manifest, &request.signature)?;

    if !is_newer(CURRENT_VERSION, &manifest.version) {
        return Err(format!("Version {} is not newer than the running {CURRENT_VERSION}", manifest.version));
    }
    for name in ALLOWED_FILES {
        if !manifest.files.contains_key(name) {
            return Err(format!("The update does not include {name}"));
        }
    }
    if manifest.files.keys().any(|name| !ALLOWED_FILES.contains(&name.as_str())) {
        return Err("The update lists files this agent will not replace".to_string());
    }

    let install_dir = std::env::current_exe()
        .map_err(|e| format!("Can't find the install folder: {e}"))?
        .parent()
        .map(Path::to_path_buf)
        .ok_or("Can't find the install folder")?;
    let staging = install_dir.join("update");
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| format!("Can't create the staging folder: {e}"))?;

    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;

    for name in ALLOWED_FILES {
        let entry = &manifest.files[name];
        if entry.size == 0 || entry.size > MAX_FILE_BYTES {
            return Err(format!("{name} has an unreasonable size in the manifest"));
        }
        let url = request.downloads.get(name).ok_or_else(|| format!("No download link for {name}"))?;
        if !download_url_ok(url, server_url) {
            return Err(format!("The download link for {name} does not point at the Sentinel server"));
        }
        info!("Downloading update file {name} ({} bytes)", entry.size);
        let response = http.get(url).send().await.map_err(|e| format!("Download of {name} failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("Download of {name} failed: HTTP {}", response.status()));
        }
        let bytes = response.bytes().await.map_err(|e| format!("Download of {name} failed: {e}"))?;
        if bytes.len() as u64 != entry.size || !sha256_hex(&bytes).eq_ignore_ascii_case(&entry.sha256) {
            return Err(format!("{name} does not match the signed manifest, so it was not installed"));
        }
        std::fs::write(staging.join(format!("{name}.new")), &bytes).map_err(|e| format!("Can't write {name}: {e}"))?;
    }

    launch_swap(&install_dir, &staging)?;
    Ok(manifest.version)
}

const SWAP_SCRIPT: &str = r#"
param([string]$Dir, [string]$Service)
$ErrorActionPreference = 'Continue'
$log = Join-Path $Dir 'update\update.log'
function Log($m) { Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format s), $m) }
$files = 'sentinel-agent.exe', 'sentinel-agent-helper.exe'
Start-Sleep -Seconds 3
Log 'stopping service'
Stop-Service -Name $Service -Force -ErrorAction SilentlyContinue
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Service -Name $Service).Status -ne 'Stopped' -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
Get-Process -Name 'sentinel-agent','sentinel-agent-helper' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
try {
  foreach ($f in $files) {
    $target = Join-Path $Dir $f
    Move-Item -Path $target -Destination "$target.old" -Force
    Move-Item -Path (Join-Path $Dir "update\$f.new") -Destination $target -Force
  }
  Log 'files replaced, starting service'
  Start-Service -Name $Service
  $deadline = (Get-Date).AddSeconds(45)
  while ((Get-Service -Name $Service).Status -ne 'Running' -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  Start-Sleep -Seconds 10
  if ((Get-Service -Name $Service).Status -ne 'Running') { throw 'service did not stay running' }
  foreach ($f in $files) { Remove-Item -Path (Join-Path $Dir "$f.old") -Force -ErrorAction SilentlyContinue }
  Log 'update complete'
} catch {
  Log ("update failed, rolling back: " + $_)
  Stop-Service -Name $Service -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  foreach ($f in $files) {
    $target = Join-Path $Dir $f
    if (Test-Path "$target.old") { Move-Item -Path "$target.old" -Destination $target -Force }
  }
  Start-Service -Name $Service
  Log 'rolled back'
}
"#;

fn launch_swap(install_dir: &Path, staging: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let script: PathBuf = staging.join("apply-update.ps1");
    std::fs::write(&script, SWAP_SCRIPT).map_err(|e| format!("Can't write the update script: {e}"))?;
    warn!("Update verified; handing over to the swap script, the service will restart");
    std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .arg("-Dir")
        .arg(install_dir)
        .arg("-Service")
        .arg(crate::service::SERVICE_NAME)
        .creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Can't start the update script: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Produced by agent/scripts/sign-update.mjs with a throwaway key whose
    // private half was discarded, so this proves the Node signer and this
    // verifier agree on the format.
    const TEST_PUBLIC_KEY: &str = "O4Rnj3xz4QhFU0DfHs8NeywrebQ7mIoTmK6YwL/PPzA=";
    const TEST_MANIFEST: &str = r#"{"version":"9.9.9","files":{"sentinel-agent.exe":{"sha256":"2492d0aab91866a8e7f71ccab537fef34fb36a16ab1b6e90b14ef0bb839f4f4d","size":7},"sentinel-agent-helper.exe":{"sha256":"f7847a9a1e7b9dacb2794f94ec5c9240e6f0f92030c7c4e56ac6154d63597c06","size":7}}}"#;
    const TEST_SIGNATURE: &str = "IxlnUgcA9FiDDvdmWVB8bPy9xHnh/i4p3zPtNO0ALY1Xe0eVXgozYGvS48LfOvtgvXSZTdSQ2JjD5tLqjFR6BQ==";

    #[test]
    fn a_manifest_signed_by_the_release_script_verifies() {
        let manifest = verify_manifest(TEST_PUBLIC_KEY, TEST_MANIFEST, TEST_SIGNATURE).unwrap();
        assert_eq!(manifest.version, "9.9.9");
        assert_eq!(manifest.files["sentinel-agent.exe"].size, 7);
    }

    #[test]
    fn a_changed_manifest_is_refused() {
        let tampered = TEST_MANIFEST.replace("9.9.9", "9.9.8");
        assert!(verify_manifest(TEST_PUBLIC_KEY, &tampered, TEST_SIGNATURE).is_err());
        let swapped_hash = TEST_MANIFEST.replace("2492d0aa", "deadbeef");
        assert!(verify_manifest(TEST_PUBLIC_KEY, &swapped_hash, TEST_SIGNATURE).is_err());
    }

    #[test]
    fn a_signature_from_another_key_is_refused() {
        let other_key = "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo="; // RFC 8032 test key 1
        assert!(verify_manifest(other_key, TEST_MANIFEST, TEST_SIGNATURE).is_err());
    }

    #[test]
    fn garbage_keys_and_signatures_are_errors_not_panics() {
        assert!(verify_manifest("not base64!!", TEST_MANIFEST, TEST_SIGNATURE).is_err());
        assert!(verify_manifest(TEST_PUBLIC_KEY, TEST_MANIFEST, "AAAA").is_err());
        assert!(verify_manifest("AAAA", TEST_MANIFEST, TEST_SIGNATURE).is_err());
    }

    #[test]
    fn only_a_strictly_newer_version_counts() {
        assert!(is_newer("0.4.0", "0.5.0"));
        assert!(is_newer("0.4.0", "0.4.1"));
        assert!(is_newer("0.9.0", "0.10.0"));
        assert!(!is_newer("0.4.0", "0.4.0"));
        assert!(!is_newer("0.4.0", "0.3.9"));
        assert!(!is_newer("0.4.0", "garbage"));
    }

    #[test]
    fn sha256_matches_the_known_digest() {
        assert_eq!(sha256_hex(b"exe-one"), "2492d0aab91866a8e7f71ccab537fef34fb36a16ab1b6e90b14ef0bb839f4f4d");
    }

    #[test]
    fn downloads_must_come_from_the_sentinel_server() {
        let server = "https://sentinel-api.onrender.com";
        assert!(download_url_ok("https://sentinel-api.onrender.com/api/agent-updates/download/abc", server));
        assert!(!download_url_ok("https://evil.example/api/agent-updates/download/abc", server));
        assert!(!download_url_ok("http://sentinel-api.onrender.com/x", server));
        assert!(!download_url_ok("https://sentinel-api.onrender.com.evil.example/x", server));
        assert!(download_url_ok("http://localhost:5000/x", "http://localhost:5000"));
    }
}
