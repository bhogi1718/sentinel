import type { Socket } from "socket.io-client";
import type { DeviceRef } from "@/api/paths";

/// A live view as video: WebRTC, straight from the laptop to this browser
/// (or through a relay when the networks between them don't allow that).
/// The backend authorizes the view and passes the connection details along,
/// but the picture doesn't go through it. See docs/architecture/live-view.md.

const CONFIG_TIMEOUT_MS = 10_000;
/// Longer than the backend waits for the laptop's answer.
const START_TIMEOUT_MS = 15_000;
const GATHER_TIMEOUT_MS = 2_000;
const CONNECT_TIMEOUT_MS = 8_000;

/// Best picture for the least data first. H.264 is what nearly every device
/// can play.
const CODEC_ORDER = ["video/av1", "video/h264", "video/vp9", "video/vp8"];

export interface VideoConnection {
  peer: RTCPeerConnection;
  stream: MediaStream;
}

export interface VideoStats {
  framesDecoded: number;
  width: number;
  height: number;
  /// Whether the video goes through a relay instead of directly.
  relayed: boolean;
  roundTripMs: number | null;
}

/// Resolves when `isDone` holds, checking on each of the peer's `event`s;
/// false if it doesn't within `timeoutMs`.
function until(peer: RTCPeerConnection, event: string, isDone: () => boolean, timeoutMs: number): Promise<boolean> {
  if (isDone()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (done: boolean) => {
      window.clearTimeout(timer);
      peer.removeEventListener(event, check);
      resolve(done);
    };
    const check = () => {
      if (isDone()) finish(true);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    peer.addEventListener(event, check);
  });
}

function preferCodecs(transceiver: RTCRtpTransceiver): void {
  const codecs = RTCRtpReceiver.getCapabilities?.("video")?.codecs;
  if (!codecs || !transceiver.setCodecPreferences) return;
  const rank = (codec: { mimeType: string }) => {
    const index = CODEC_ORDER.indexOf(codec.mimeType.toLowerCase());
    return index === -1 ? CODEC_ORDER.length : index;
  };
  transceiver.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b)));
}

/// Connects to a device's live video. Throws, with everything cleaned up, if
/// video isn't possible; the caller then asks for frames instead.
export async function openVideo(socket: Socket, target: DeviceRef): Promise<VideoConnection> {
  if (typeof RTCPeerConnection === "undefined") throw new Error("This browser can't receive video");

  const config = (await socket.timeout(CONFIG_TIMEOUT_MS).emitWithAck("video:config", target)) as {
    success: boolean;
    error?: string;
    iceServers?: RTCIceServer[];
  };
  if (!config.success) throw new Error(config.error ?? "Video isn't available");

  const peer = new RTCPeerConnection({ iceServers: config.iceServers });
  try {
    // Receive only: this page never sends the laptop anything.
    const transceiver = peer.addTransceiver("video", { direction: "recvonly" });
    preferCodecs(transceiver);
    await peer.setLocalDescription(await peer.createOffer());
    // The offer lists every route found, so one round trip is enough.
    await until(peer, "icegatheringstatechange", () => peer.iceGatheringState === "complete", GATHER_TIMEOUT_MS);

    const answer = (await socket
      .timeout(START_TIMEOUT_MS)
      .emitWithAck("video:start", { ...target, sdp: peer.localDescription?.sdp })) as { success: boolean; error?: string; sdp?: string };
    if (!answer.success || !answer.sdp) throw new Error(answer.error ?? "Video couldn't start");

    await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    // Show each frame as soon as it arrives; smoothing would add delay.
    const receiver = transceiver.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null };
    if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;

    const connected = await until(
      peer,
      "connectionstatechange",
      () => peer.connectionState === "connected" || peer.connectionState === "failed",
      CONNECT_TIMEOUT_MS,
    );
    if (!connected || peer.connectionState !== "connected") throw new Error("The laptop couldn't be reached for video");
    return { peer, stream: new MediaStream([transceiver.receiver.track]) };
  } catch (err) {
    peer.close();
    throw err;
  }
}

/// What the connection is delivering right now.
export async function readVideoStats(peer: RTCPeerConnection): Promise<VideoStats | null> {
  const report = await peer.getStats();
  let video: Record<string, unknown> | undefined;
  let pair: Record<string, unknown> | undefined;
  report.forEach((entry: Record<string, unknown>) => {
    if (entry.type === "inbound-rtp" && entry.kind === "video") video = entry;
    if (entry.type === "candidate-pair" && entry.state === "succeeded" && entry.nominated) pair = entry;
  });
  if (!video) return null;

  const isRelay = (id: unknown) =>
    (report as unknown as Map<unknown, { candidateType?: string }>).get(id)?.candidateType === "relay";
  return {
    framesDecoded: Number(video.framesDecoded ?? 0),
    width: Number(video.frameWidth ?? 0),
    height: Number(video.frameHeight ?? 0),
    relayed: pair ? isRelay(pair.localCandidateId) || isRelay(pair.remoteCandidateId) : false,
    roundTripMs: typeof pair?.currentRoundTripTime === "number" ? Math.round(pair.currentRoundTripTime * 1000) : null,
  };
}
