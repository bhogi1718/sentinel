# Live view

Status: implemented.

## Goal

Watching a laptop's screen should feel like watching a shared screen in a video call: the whole screen, sharp, smooth and with little delay. The first version relayed still pictures through the backend, at most two a second and 1280 pixels wide. Every byte counted against Render's 5 GB a month.

## How the picture travels

Live view is **video** where possible: WebRTC, encrypted, straight from the laptop to the viewer's browser. The backend decides who may watch and passes the connection details along, but the video doesn't go through it.

1. The dashboard asks for `video:config`. The backend authorizes it and returns the servers needed to find a route (STUN, plus a TURN relay if configured).
2. The browser makes a receive-only offer listing every route it found and sends it with `video:start`. The backend authorizes again and forwards it to the agent as `video:offer`.
3. The agent service hands the offer to the per-session helper, the only process that can see the desktop. The helper starts capturing, answers, and sends video.
4. The answer goes back as `video:answer`, and the browser connects.

If any step fails, or there's no connection within 8 seconds, the dashboard asks for **frames** with `stream:start`: the original JPEGs over Socket.IO. Older agents, which don't announce the `video` capability, go straight there, and so does the simulated demo laptop. The badge on the picture says which one it is.

| | Video | Frames |
| --- | --- | --- |
| Path | Laptop to browser, or through a relay | Through the backend |
| Picture | Full resolution, up to 30 a second | 1280 px wide, up to 2 a second |
| Streams | One per viewer, at most 4 | One, shared |

## What the laptop does

- `agent/src/video_sender.rs` (helper): captures the whole desktop across all monitors, with the pointer, and encodes it for each viewer. Uses `libwebrtc`, Google's WebRTC engine packaged by LiveKit.
- `agent/src/live_video.rs` (service): passes offers and answers between the backend and the helper, and keeps the list of allowed views.
- AV1 is preferred, then H.264, VP9 and VP8, whichever the browser can play. Encoding runs on the processor.
- On a slow connection it drops frames before sharpness: text that can't be read is worse than less smooth motion.

Measured on one laptop (i5-13420H, 1920x1080), with the browser on the same machine: 30 frames a second, 0.05 to 0.09 seconds of delay, 3 to 5% CPU on a still screen and 12 to 15% while everything scrolls. A still screen uses almost no data; scrolling uses 1 to 4 Mbps.

## Ending a view

Because the backend doesn't carry the video, it can't stop it by no longer relaying it. So a view has to be kept alive:

- The backend sends `video:stop` as soon as a viewer stops, closes the dashboard, loses the role that lets them watch, or their session ends.
- Every 10 seconds it also sends `video:lease`, the list of views still allowed. The agent closes any view missing from it, so a lost `video:stop` doesn't matter. The list can only remove views, never add one.
- With no list for 30 seconds, the agent closes every view.
- The service repeats the list to the helper every 3 seconds. If the service stops or crashes, the helper closes every view within about 10 seconds.

A dashboard's connection ends when its access token expires, every 15 minutes, and its views end with it. The dashboard reopens them by itself with a renewed session.

## Safety

- **View-only by construction.** The laptop's one track is outgoing and it never opens a data channel, so the connection can't carry input to the laptop.
- **No on-screen indicator.** The live view runs without a banner on the laptop, the way unattended-access RMM tools do. Because of that, whoever runs Sentinel must own the devices or have the consent of the people using them; that belongs in the Terms of Service before this is offered to anyone else. (The earlier mandatory "being viewed" banner was removed at the owner's request; `show_view_indicator` in `agent.toml` is ignored.)
- **Authorized like every other look at a screen:** membership, `screen:view` (Owners and Admins) and the device's organization, checked for both messages and re-checked while watching.
- **Audited.** One start and one end per viewer. Switching between video and frames is one viewing. A video attempt that fails isn't an entry of its own; the frames that follow it are.
- **IP addresses.** A direct connection shows the laptop and the viewer's browser each other's IP address, as in most video calls.

## The relay

Some networks block direct connections. `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN` on the backend enable Cloudflare's TURN relay (1,000 GB a month free). To set it up: Cloudflare dashboard > **Realtime** > **TURN Server** > create a key, then copy the key ID and the secret, which is shown once.

Without them, video still works over direct connections and falls back to frames elsewhere. Viewers and agents only ever get temporary credentials, valid for 4 hours. The relay passes encrypted video it can't read.

## Limits

- The lock screen and administrator (UAC) prompts can't be captured. The picture stops there, and the dashboard says why.
- No sound.
- The agent is about 20 MB larger, and its first build takes several minutes: it downloads a prebuilt WebRTC library. `agent/.cargo/config.toml` links the static C runtime, which that library needs.
- To try a build next to an installed agent, compile it with `SENTINEL_HELPER_PIPE` set to another pipe name.
