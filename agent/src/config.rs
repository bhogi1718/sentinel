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
        toml::from_str(&contents).map_err(|e| format!("Failed to parse config file: {e}"))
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
}
