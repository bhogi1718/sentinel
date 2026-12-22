use serde::Deserialize;
use std::path::Path;

#[derive(Debug, Deserialize)]
pub struct Config {
    pub server_url: String,
    pub device_token: String,
    #[serde(default = "default_battery_low_threshold")]
    pub battery_low_threshold: u8,
    #[serde(default = "default_network_check_interval_secs")]
    pub network_check_interval_secs: u64,
    /// File browsing is confined to this directory (and everything under
    /// it). Configured explicitly rather than read from the USERPROFILE
    /// environment variable, because the agent runs as a Windows Service
    /// under LocalSystem - its own USERPROFILE points at the SYSTEM
    /// profile, not the interactive user's actual home directory.
    pub browse_root: String,
    /// Whether this laptop will run PowerShell scripts sent from the console.
    /// Off unless the laptop's owner turns it on here; nothing remote can.
    #[serde(default)]
    pub allow_scripts: bool,
    /// Whether this laptop will report where it is while it is marked
    /// missing. Off unless its owner turns it on here; nothing remote can.
    #[serde(default)]
    pub allow_location: bool,
}

fn default_battery_low_threshold() -> u8 {
    15
}

fn default_network_check_interval_secs() -> u64 {
    15
}

impl Config {
    pub fn load(path: &Path) -> Result<Self, String> {
        let contents = std::fs::read_to_string(path)
            .map_err(|e| format!("Failed to read config file at {}: {e}", path.display()))?;
        let mut config: Config = toml::from_str(&contents).map_err(|e| format!("Failed to parse config file: {e}"))?;
        // The token is stored encrypted; everything after this point uses it plain.
        config.device_token = crate::token_protect::reveal(&config.device_token)?;
        Ok(config)
    }

    /// Encrypts a plain `device_token` left in the file by a version from
    /// before tokens were protected. Best effort: the agent runs either way.
    /// Returns true if the file was rewritten.
    pub fn protect_stored_token(path: &Path) -> Result<bool, String> {
        let contents = std::fs::read_to_string(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
        let mut doc: toml_edit::DocumentMut = contents.parse().map_err(|e| format!("{} isn't valid TOML: {e}", path.display()))?;
        let Some(token) = doc.get("device_token").and_then(|v| v.as_str()).map(str::to_string) else {
            return Ok(false);
        };
        if crate::token_protect::is_protected(&token) {
            return Ok(false);
        }
        doc["device_token"] = toml_edit::value(crate::token_protect::protect(&token)?);
        std::fs::write(path, doc.to_string()).map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_old_config_that_hid_the_viewing_banner_still_loads() {
        let config: Config = toml::from_str(
            "server_url = 'https://x'\ndevice_token = 't'\nbrowse_root = 'C:\\Users\\me'\nshow_view_indicator = false\n",
        )
        .expect("a removed setting must not stop the agent");
        assert_eq!(config.browse_root, "C:\\Users\\me");
    }

    #[cfg(windows)]
    #[test]
    fn a_plain_token_is_encrypted_in_place_and_still_loads() {
        let path = std::env::temp_dir().join(format!("sentinel-config-{}.toml", std::process::id()));
        std::fs::write(&path, "# mine\nserver_url = 'https://x'\ndevice_token = 'plain-token'\nbrowse_root = 'C:\\Users\\me'\n").unwrap();

        assert!(Config::protect_stored_token(&path).unwrap());
        let written = std::fs::read_to_string(&path).unwrap();
        assert!(!written.contains("plain-token"));
        assert!(written.contains("# mine"));
        assert_eq!(Config::load(&path).unwrap().device_token, "plain-token");
        // Already protected: left alone.
        assert!(!Config::protect_stored_token(&path).unwrap());

        let _ = std::fs::remove_file(&path);
    }
}
