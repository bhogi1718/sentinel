use serde::{Deserialize, Serialize};
use std::io::Write;
use std::time::Duration;
use windows::Win32::Security::SECURITY_ATTRIBUTES;

/// Named pipe the per-session helper (helper_main.rs) listens on as a pipe
/// server, and the LocalSystem service (this binary, processes/mod.rs and
/// screenshot/mod.rs) connects to as a client. It has to be this way round
/// even though the service runs with far higher privilege: creating/owning
/// a named pipe server needs no special session access, but only a process
/// actually running *inside* the interactive session (the helper) can reach
/// that session's desktop for window enumeration or screen capture - a
/// LocalSystem service has no desktop of its own to answer from (see
/// windows_apps.rs for why). So the low-privilege, session-bound process is
/// the server here, and the high-privilege, session-less service is the
/// client reaching out to it.
///
/// The name can be changed when compiling (SENTINEL_HELPER_PIPE), to try a
/// build beside an installed agent without the two answering each other.
pub const PIPE_NAME: &str = match option_env!("SENTINEL_HELPER_PIPE") {
    Some(name) => name,
    None => r"\\.\pipe\SentinelAgentHelper",
};

/// The pipe's access list: SYSTEM (the service, which connects in as a
/// client) and the user this helper runs as. Built per process by
/// `pipe_sddl`, so no other account - including other users signed in on
/// the same machine - can connect. Granting the whole Interactive group
/// instead would let every interactively logged-on user request
/// screenshots and live frames. GA (Generic All) rather than a narrower
/// right because both ends need read+write+FILE_CREATE_PIPE_INSTANCE for
/// reconnect.
pub fn pipe_sddl(owner_sid: &str) -> String {
    format!("D:(A;;GA;;;SY)(A;;GA;;;{owner_sid})")
}

/// The SID of the account this process runs as, in its string form
/// (for example `S-1-5-21-...`).
pub fn current_user_sid_string() -> windows::core::Result<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
    use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;

        // The first call only reports how much room the answer needs.
        // Buffer is word-aligned because it is read as a TOKEN_USER.
        let mut needed = 0u32;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut needed);
        let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
        let mut buffer = vec![0usize; words];
        let result = GetTokenInformation(
            token,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            needed,
            &mut needed,
        );
        let _ = CloseHandle(token);
        result?;

        let user = &*(buffer.as_ptr() as *const TOKEN_USER);
        let mut sid_wide = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut sid_wide)?;
        let text = sid_wide.to_string();
        let _ = LocalFree(Some(HLOCAL(sid_wide.0.cast())));
        text.map_err(|_| windows::core::Error::from_thread())
    }
}

/// Builds the win32 security attributes for
/// `create_with_security_attributes_raw`, scoped to
/// [`PIPE_SECURITY_DESCRIPTOR_SDDL`]. Returned handles/buffers must outlive
/// the pipe-create call that consumes the raw pointer.
pub struct PipeSecurityAttributes {
    descriptor: windows::Win32::Security::PSECURITY_DESCRIPTOR,
    attributes: windows::Win32::Security::SECURITY_ATTRIBUTES,
}

impl PipeSecurityAttributes {
    pub fn build() -> windows::core::Result<Self> {
        use windows::core::PCWSTR;
        use windows::Win32::Security::Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW;
        use windows::Win32::Security::PSECURITY_DESCRIPTOR;

        let sddl = pipe_sddl(&current_user_sid_string()?);
        let sddl_wide: Vec<u16> = sddl
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(sddl_wide.as_ptr()),
                windows::Win32::Security::Authorization::SDDL_REVISION_1,
                &mut descriptor,
                None,
            )?;
        }

        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: false.into(),
        };

        Ok(Self { descriptor, attributes })
    }

    pub fn as_ptr(&self) -> *mut std::ffi::c_void {
        &self.attributes as *const SECURITY_ATTRIBUTES as *mut std::ffi::c_void
    }
}

impl Drop for PipeSecurityAttributes {
    fn drop(&mut self) {
        if !self.descriptor.0.is_null() {
            unsafe {
                let freed = windows::Win32::Foundation::LocalFree(Some(windows::Win32::Foundation::HLOCAL(self.descriptor.0)));
                debug_assert!(freed.0.is_null(), "LocalFree should return NULL on success");
            }
        }
    }
}

/// What the service is asking the helper to do. The client writes one of
/// these (JSON, newline-terminated) before reading a response - originally
/// the pipe only ever answered one fixed question (windowed PIDs) so no
/// request payload was needed at all, but adding a second capability
/// (screenshots) means the helper now needs to be told which one a given
/// connection wants.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum HelperRequest {
    WindowedPids,
    Screenshot,
    /// One live-stream frame: capture the virtual screen, downscale to at
    /// most `max_width` px wide and JPEG-encode at `quality` (1-100). The
    /// service asks for these on a repeating interval while a view session
    /// is active (see socket_client.rs's stream loop). Kept as individual
    /// request/response round trips rather than a persistent streaming
    /// connection so the existing single-shot pipe model - and its
    /// run_with_timeout hang protection - carries over unchanged.
    StreamFrame { max_width: u32, quality: u8 },
    /// A viewer's browser wants live video: answer its WebRTC offer and
    /// start sending (see video_sender.rs). Replies with a VideoAnswer.
    VideoOffer { view_id: String, sdp: String, ice_servers: Vec<WireIceServer> },
    /// The live video views that are still allowed; any other is closed.
    /// Repeated while there are any. No reply.
    VideoSync { view_ids: Vec<String> },
    /// Replace the shapes shown on the shared annotation overlay (the
    /// transparent, click-through, DISPLAY-ONLY layer - see
    /// annotation_overlay.rs). Coordinates are normalized 0..1.
    Annotate { shapes: Vec<WireShape> },
    /// Clear the shared annotation overlay.
    AnnotateClear,
    /// Where the laptop is now (Windows Location, see geolocation.rs).
    Location,
}

/// The helper's answer to `Location`.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct LocationResponse {
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub error: Option<String>,
    #[serde(default)]
    pub latitude: f64,
    #[serde(default)]
    pub longitude: f64,
    /// Radius of uncertainty, metres.
    #[serde(default)]
    pub accuracy_m: f64,
    /// Wi-Fi, Cellular, Satellite, IPAddress, ...
    #[serde(default)]
    pub source: String,
}

/// A STUN or TURN server, in the form browsers and the backend use.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WireIceServer {
    pub urls: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential: Option<String>,
}

/// The helper's reply to a VideoOffer: the answer, or why there is none.
#[derive(Debug, Serialize, Deserialize)]
pub struct VideoAnswer {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sdp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// A point in normalized (0..1) virtual-screen coordinates.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WirePoint {
    pub x: f32,
    pub y: f32,
}

/// One annotation shape, normalized, as it crosses the wire from the
/// dashboard through the service to the helper's overlay. `width` is a
/// fraction of screen width so a stroke scales with resolution.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WireShape {
    pub tool: String,  // "pen" | "arrow" | "rect" | "highlight"
    pub color: String, // "#rrggbb"
    pub width: f32,
    pub points: Vec<WirePoint>,
}

/// One request/response round trip: the service asks "what does the
/// interactive desktop's window list look like right now", the helper
/// (running in the user's own session, with natural desktop access - no
/// Session-0 crossing needed) answers with the PIDs it found. See
/// windows_apps.rs for why this whole companion-process design exists:
/// EnumWindows/OpenInputDesktop cannot be made to work reliably from a
/// LocalSystem service process itself.
#[derive(Debug, Serialize, Deserialize)]
pub struct WindowedPidsResponse {
    pub pids: Vec<u32>,
}

/// Screenshot responses are framed as `[4-byte little-endian header
/// length][JSON header][raw PNG bytes]` rather than JSON-with-embedded-
/// base64: a captured desktop is commonly several hundred KB to a few MB,
/// and base64 both inflates that by a third and forces a full extra copy
/// to encode/decode. The header carries only metadata; PNG bytes follow it
/// as-is on the wire.
#[derive(Debug, Serialize, Deserialize)]
pub struct ScreenshotHeader {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub png_byte_len: u32,
}

/// Same `[4-byte LE header length][JSON header][raw JPEG bytes]` framing as
/// ScreenshotHeader, for live stream frames. Separate type because a frame
/// carries JPEG (not PNG) bytes and the field name should say so.
#[derive(Debug, Serialize, Deserialize)]
pub struct StreamFrameHeader {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub jpeg_byte_len: u32,
}

/// Writes a request as newline-terminated JSON - the wire format
/// helper_main.rs's `read_request` expects. Shared by every synchronous
/// pipe client (processes/mod.rs, screenshot/mod.rs) so the framing logic
/// exists in exactly one place.
pub fn write_request(pipe: &mut impl Write, request: &HelperRequest) -> std::io::Result<()> {
    let mut line = serde_json::to_vec(request)?;
    line.push(b'\n');
    pipe.write_all(&line)
}

/// Runs `f` on a dedicated thread and waits at most `timeout` for it to
/// finish, returning `None` on timeout.
///
/// Exists because talking to the helper over the pipe (`std::fs::File`'s
/// blocking `read`/`write`) has no built-in timeout of any kind: Windows
/// named-pipe reads in byte/blocking mode block until data arrives or the
/// pipe handle is closed, with no way to attach a deadline via the
/// synchronous std API. Once `OpenOptions::open` succeeds (the helper *is*
/// running and accepted the connection), everything after that point -
/// `write_request`, `read_to_end`/`read_exact` - can hang forever if the
/// helper then never responds and never closes its end: e.g. it is wedged
/// mid-request, or its session went non-interactive (a logoff, an RDP
/// session switch, Fast User Switching) partway through a desktop/GDI call
/// that itself has no timeout. Without this wrapper that hang propagates
/// all the way up through `tokio::task::spawn_blocking` to the async
/// handler awaiting it in socket_client.rs, and from there - since every
/// socket.io event callback runs inline on the single task that drives the
/// whole connection's packet stream - to freezing the entire agent
/// (metrics, commands, reconnect-on-disconnect, everything) while the
/// Windows Service itself stays reported as "Running".
///
/// On timeout, `f`'s thread is simply abandoned: it keeps running, still
/// pinned to whatever blocking call it's stuck in, and its eventual result
/// (if any) is silently dropped when the channel send fails. That's a
/// bounded, rare per-call thread leak - one OS thread sitting idle in a
/// pipe read until the helper process is eventually restarted or killed -
/// which is a small price for guaranteeing the *caller* never blocks past
/// `timeout` no matter how badly the helper misbehaves.
pub fn run_with_timeout<T, F>(timeout: Duration, f: F) -> Option<T>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        // Errors only if the receiver already timed out and was dropped -
        // nothing to do at that point, the result is simply discarded.
        let _ = tx.send(f());
    });
    rx.recv_timeout(timeout).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pipe_access_is_limited_to_system_and_the_owner() {
        let sddl = pipe_sddl("S-1-5-21-1-2-3-1001");
        assert_eq!(sddl, "D:(A;;GA;;;SY)(A;;GA;;;S-1-5-21-1-2-3-1001)");
        assert!(!sddl.contains(";IU)"), "the Interactive group must not be granted access");
    }

    #[test]
    fn the_current_user_sid_is_read_and_the_descriptor_builds() {
        let sid = current_user_sid_string().expect("read current user SID");
        assert!(sid.starts_with("S-1-5-"), "unexpected SID format: {sid}");
        assert!(PipeSecurityAttributes::build().is_ok(), "pipe descriptor should build for this user");
    }

    #[test]
    fn run_with_timeout_returns_the_result_when_the_closure_finishes_in_time() {
        let result = run_with_timeout(Duration::from_secs(1), || 42);
        assert_eq!(result, Some(42));
    }

    #[test]
    fn run_with_timeout_bounds_a_closure_that_never_returns() {
        // Simulates exactly the bug this exists to prevent: a helper-pipe
        // read that blocks forever because the helper accepted the
        // connection but then never responded (see fetch_windowed_pids /
        // capture_screenshot). Before this wrapper existed, that call had
        // no way to bound itself at all - the caller, and transitively the
        // entire agent's socket.io connection (see socket_client.rs's
        // `connect()` doc comment for why), would hang right along with it.
        let start = std::time::Instant::now();
        let result: Option<()> = run_with_timeout(Duration::from_millis(200), || {
            std::thread::sleep(Duration::from_secs(3600));
        });
        assert_eq!(result, None);
        assert!(
            start.elapsed() < Duration::from_secs(2),
            "run_with_timeout took {:?}, expected it to return promptly after its 200ms timeout",
            start.elapsed(),
        );
    }
}
