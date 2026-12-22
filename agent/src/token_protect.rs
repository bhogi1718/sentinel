//! Keeps the device token in `agent.toml` encrypted with Windows DPAPI.
//!
//! The file then holds `dpapi:<hex>` instead of the token, so a copy of it
//! (a backup, a synced folder, a screenshot of the file) is useless on any
//! other machine. The key is the machine's, not a user's: the service runs
//! as LocalSystem and pairing runs as an administrator, so a per-user key
//! would not open for the other. That means code running on this same
//! machine can still decrypt it; this guards the file, not a compromised PC.

const PREFIX: &str = "dpapi:";

/// True if `value` is already in the protected form.
pub fn is_protected(value: &str) -> bool {
    value.starts_with(PREFIX)
}

/// The protected form of `token`. Falls back to the plain token (with the
/// reason) where encryption is unavailable, so pairing never fails over it.
pub fn protect(token: &str) -> Result<String, String> {
    let sealed = imp::seal(token.as_bytes())?;
    Ok(format!("{PREFIX}{}", to_hex(&sealed)))
}

/// The plain token for a stored value: decrypts a protected one, and passes
/// a plain one (a config from before this existed) through unchanged.
pub fn reveal(stored: &str) -> Result<String, String> {
    let Some(hex) = stored.strip_prefix(PREFIX) else {
        return Ok(stored.to_string());
    };
    let sealed = from_hex(hex).ok_or("The stored device token is damaged (not valid hex)")?;
    let plain = imp::open(&sealed)?;
    String::from_utf8(plain).map_err(|_| "The stored device token did not decrypt to text".to_string())
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

#[cfg(windows)]
mod imp {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_LOCAL_MACHINE, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    const FLAGS: u32 = CRYPTPROTECT_LOCAL_MACHINE | CRYPTPROTECT_UI_FORBIDDEN;

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }

    /// Copies a blob DPAPI allocated, then frees it.
    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        // SAFETY: DPAPI filled `out` with a LocalAlloc'd buffer of cbData
        // bytes; it is read once and freed once.
        unsafe {
            let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            let _ = LocalFree(Some(HLOCAL(out.pbData as *mut core::ffi::c_void)));
            bytes
        }
    }

    pub fn seal(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(plain);
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: both blobs are valid for the call; `input` outlives it.
        unsafe { CryptProtectData(&input, None, None, None, None, FLAGS, &mut output) }
            .map_err(|e| format!("Windows could not encrypt the device token: {e}"))?;
        Ok(take(output))
    }

    pub fn open(sealed: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(sealed);
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: as in `seal`.
        unsafe { CryptUnprotectData(&input, None, None, None, None, FLAGS, &mut output) }
            .map_err(|e| format!("Windows could not decrypt the device token (was agent.toml copied from another computer? Pair again): {e}"))?;
        Ok(take(output))
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn seal(_: &[u8]) -> Result<Vec<u8>, String> {
        Err("Token encryption needs Windows".into())
    }
    pub fn open(_: &[u8]) -> Result<Vec<u8>, String> {
        Err("Token decryption needs Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_token_passes_through() {
        assert_eq!(reveal("abc123").unwrap(), "abc123");
        assert!(!is_protected("abc123"));
    }

    #[cfg(windows)]
    #[test]
    fn a_protected_token_round_trips_and_hides_the_token() {
        let stored = protect("super-secret-device-token").unwrap();
        assert!(is_protected(&stored));
        assert!(!stored.contains("super-secret"));
        assert_eq!(reveal(&stored).unwrap(), "super-secret-device-token");
    }

    #[cfg(windows)]
    #[test]
    fn a_damaged_protected_token_is_an_error_not_a_panic() {
        assert!(reveal("dpapi:zz").is_err());
        assert!(reveal("dpapi:abc").is_err());
        assert!(reveal("dpapi:00ff00ff").is_err());
    }

    #[test]
    fn hex_round_trips() {
        assert_eq!(from_hex(&to_hex(&[0, 1, 254, 255])).unwrap(), vec![0, 1, 254, 255]);
        assert!(from_hex("é1").is_none());
    }
}
