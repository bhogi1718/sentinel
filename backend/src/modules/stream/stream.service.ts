import { randomUUID } from "crypto";
import { ApiError } from "../../common/ApiError";
import { logger } from "../../config/logger";
import { auditService, failureReason } from "../audit/audit.service";
import { AuditActor, AuditDevice } from "../audit/audit.types";
import { connectedAgentFor } from "../device/agentConnection";
import { OrgDevice } from "../device/device.types";
import { broadcastStreamFrame, broadcastStreamState, findAgentSocket } from "../../realtime/socket";
import { DeviceBoundRequest, settlePending } from "../../realtime/pendingRequests";
import { AnnotationUpdate, VideoAnswer } from "./stream.validation";
import { iceServers } from "./iceServers";

// A live view reaches its viewer in one of two ways:
//
// - video: WebRTC, straight from the laptop to the viewer's browser. This
//   server only passes the connection offer and answer along. One connection
//   per viewer.
// - frames: JPEGs relayed through this server to the device's stream room.
//   The fallback, and what agents too old for video use. The agent sends one
//   stream however many viewers there are.
//
// See docs/architecture/live-view.md.

// Frame parameters sent to the agent on stream:start. Kept here
// (not hardcoded in the agent) so the viewing side owns the quality/rate
// tradeoff; the agent falls back to its own defaults if any are omitted.
const STREAM_MAX_WIDTH = 1280;
const STREAM_QUALITY = 55;
const STREAM_INTERVAL_MS = 500;

// The 36-char UUID session id the agent prefixes onto every binary frame
// (see socket_client.rs's stream_loop), so a frame can be matched to the
// session that is currently active and any late frame from a just-stopped
// session can be dropped.
const SESSION_ID_PREFIX_LENGTH = 36;

/// One dashboard tab watching a live view: its socket, and the member
/// behind it - each viewer's start and end is audited separately.
export interface Viewer {
  socketId: string;
  actor: AuditActor;
}

/// Why a viewer's live view ended, as recorded in the audit log.
export type ViewEndReason = "STOPPED" | "DASHBOARD_CLOSED" | "ACCESS_REVOKED" | "DEVICE_OFFLINE" | "DEVICE_REMOVED";

interface ViewerState {
  actor: AuditActor;
  joinedAt: number;
  /// The viewer's video connection, by which the agent knows it. Null while
  /// they are being sent frames instead.
  videoId: string | null;
}

interface StreamState {
  /// The device as it was when the session started; its orgId is where this
  /// session's state is announced.
  device: AuditDevice;
  sessionId: string;
  /// Whether the agent has been told to send frames.
  framesOn: boolean;
  /// Keyed by socket id.
  viewers: Map<string, ViewerState>;
}

// At most one live-view session per device. Several dashboard tabs (of any
// authorized members) can watch the same device's session - they all join
// that device's stream room and the agent only streams once. Sessions of
// different devices are fully independent.
const sessions = new Map<string, StreamState>();

/// Each video viewer is a separate encode on the laptop, so only so many can
/// have video at once; any more get frames. The agent enforces the same cap.
export const MAX_VIDEO_VIEWERS = 4;

/// Longer than the agent allows its helper to answer (8 s).
const VIDEO_ANSWER_TIMEOUT_MS = 12_000;

/// How often each agent is told which video views are still allowed. Video
/// doesn't pass through this server, so not relaying it isn't enough to end
/// it: the agent closes any view missing from this list, and every view if
/// the lists stop for 30 seconds. That holds even if a video:stop is lost.
const VIDEO_LEASE_MS = 10_000;

interface PendingAnswer extends DeviceBoundRequest {
  resolve: (sdp: string) => void;
  reject: (error: Error) => void;
}

const pendingAnswers = new Map<string, PendingAnswer>();

let leaseTimer: NodeJS.Timeout | undefined;

function videoIds(session: StreamState): string[] {
  return [...session.viewers.values()].flatMap((viewer) => viewer.videoId ?? []);
}

function sessionsWithVideo(): StreamState[] {
  return [...sessions.values()].filter((session) => videoIds(session).length > 0);
}

function stopVideoLeasesIfIdle(): void {
  if (sessionsWithVideo().length > 0) return;
  clearInterval(leaseTimer);
  leaseTimer = undefined;
}

/// Tells every agent sending video which of its views are allowed.
async function renewVideoLeases(): Promise<void> {
  stopVideoLeasesIfIdle();
  for (const session of sessionsWithVideo()) {
    const agentSocket = await findAgentSocket(session.device.id);
    // Read after the await, so a viewer who just left isn't vouched for.
    agentSocket?.emit("video:lease", { viewIds: videoIds(session) });
  }
}

function keepVideoLeases(): void {
  if (leaseTimer) return;
  leaseTimer = setInterval(() => void renewVideoLeases(), VIDEO_LEASE_MS);
  // Never keep the process alive just for this.
  leaseTimer.unref();
}

function canSendVideo(agentSocket: { data: unknown }): boolean {
  return (agentSocket.data as { supportsVideo?: boolean } | undefined)?.supportsVideo === true;
}

async function videoAgentFor(device: OrgDevice) {
  const agentSocket = await connectedAgentFor(device, "start a live view");
  if (!canSendVideo(agentSocket)) throw ApiError.conflict("This device's agent can't send video");
  return agentSocket;
}

function auditDeviceOf(device: OrgDevice): AuditDevice {
  return { id: device.id, orgId: device.orgId, name: device.name };
}

/// Drops a session nobody is watching any more.
function endIfEmpty(session: StreamState): boolean {
  if (session.viewers.size > 0) return false;
  if (sessions.get(session.device.id) !== session) return false;
  sessions.delete(session.device.id);
  stopVideoLeasesIfIdle();
  broadcastStreamState(session.device.orgId, session.device.id, false, null);
  return true;
}

/// What the agent needs to know to send frames.
function framesRequest(sessionId: string) {
  return { sessionId, maxWidth: STREAM_MAX_WIDTH, quality: STREAM_QUALITY, intervalMs: STREAM_INTERVAL_MS };
}

function auditStart(device: AuditDevice, actor: AuditActor, error?: unknown): Promise<void> {
  return auditService.record({
    actor,
    device,
    action: "LIVE_VIEW_STARTED",
    outcome: error === undefined ? "SUCCESS" : "FAILURE",
    detail: error === undefined ? undefined : { error: failureReason(error) },
  });
}

function auditEnd(device: AuditDevice, viewer: ViewerState, reason: ViewEndReason): Promise<void> {
  return auditService.record({
    actor: viewer.actor,
    device,
    action: "LIVE_VIEW_ENDED",
    outcome: "SUCCESS",
    detail: { reason, durationSeconds: Math.round((Date.now() - viewer.joinedAt) / 1000) },
  });
}

export const streamService = {
  /// The STUN and TURN servers a viewer needs before offering a video
  /// connection. Throws if this device's agent can't send video at all, so
  /// the viewer goes straight to frames.
  async videoConfig(device: OrgDevice) {
    await videoAgentFor(device);
    return { iceServers: await iceServers() };
  },

  /// An authorized viewer offers a video connection; returns the agent's
  /// answer. Throws if video can't start, leaving nothing behind - the
  /// viewer then falls back to startViewing.
  ///
  /// A viewer who is already watching keeps their place in the audit log:
  /// this replaces how they receive the picture, not the viewing.
  async startVideo(device: OrgDevice, viewer: Viewer, offer: string): Promise<string> {
    const agentSocket = await videoAgentFor(device);
    const servers = await iceServers();

    const existing = sessions.get(device.id);
    const current = existing?.viewers.get(viewer.socketId);
    const others = existing ? videoIds(existing).filter((id) => id !== current?.videoId) : [];
    if (others.length >= MAX_VIDEO_VIEWERS) {
      throw ApiError.conflict("Too many people are already watching this device's video");
    }

    const videoId = randomUUID();
    const session: StreamState = existing ?? {
      device: auditDeviceOf(device),
      sessionId: randomUUID(),
      framesOn: false,
      viewers: new Map(),
    };
    if (!existing) sessions.set(device.id, session);
    // Registered before the offer goes out, so a list of allowed views sent
    // while the agent is still answering already includes this one.
    const previousId = current?.videoId;
    const state: ViewerState = current ?? { actor: viewer.actor, joinedAt: Date.now(), videoId };
    state.videoId = videoId;
    session.viewers.set(viewer.socketId, state);
    keepVideoLeases();
    if (previousId) agentSocket.emit("video:stop", { viewId: previousId });

    try {
      const answer = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => {
          pendingAnswers.delete(videoId);
          reject(ApiError.conflict("No response from agent"));
        }, VIDEO_ANSWER_TIMEOUT_MS);
        pendingAnswers.set(videoId, { deviceId: device.id, resolve, reject, timeout });
        agentSocket.emit("video:offer", { viewId: videoId, sdp: offer, iceServers: servers });
      });
      // They may have left, lost access or started over in the meantime;
      // whatever did that has already told the agent to stop this view.
      if (session.viewers.get(viewer.socketId)?.videoId !== videoId) throw ApiError.conflict("The live view was stopped");

      if (!existing) broadcastStreamState(device.orgId, device.id, true, session.sessionId);
      logger.info(`Live video started for device ${device.id} by viewer ${viewer.socketId}`);
      if (!current) await auditStart(session.device, viewer.actor);
      await streamService.stopFramesIfUnwatched(session);
      return answer;
    } catch (err) {
      agentSocket.emit("video:stop", { viewId: videoId });
      if (session.viewers.get(viewer.socketId)?.videoId === videoId) {
        // Someone already watching goes back to frames, which the caller
        // asks for next; a new viewer never started.
        if (current) state.videoId = null;
        else session.viewers.delete(viewer.socketId);
        endIfEmpty(session);
      }
      throw err;
    }
  },

  /// The agent's reply to a video:offer.
  resolveVideoAnswer(fromDeviceId: string, answer: VideoAnswer): void {
    const pending = settlePending(pendingAnswers, answer.viewId, fromDeviceId);
    if (!pending) return;
    if ("sdp" in answer) pending.resolve(answer.sdp);
    else pending.reject(new ApiError(502, "VIDEO_FAILED", answer.error));
  },

  /// Stops the agent's frames once every remaining viewer has video.
  async stopFramesIfUnwatched(session: StreamState): Promise<void> {
    if (!session.framesOn) return;
    if ([...session.viewers.values()].some((viewer) => viewer.videoId === null)) return;
    session.framesOn = false;
    const agentSocket = await findAgentSocket(session.device.id);
    agentSocket?.emit("stream:stop", { sessionId: session.sessionId });
  },

  /// An authorized viewer asks to start or join a device's live view by
  /// frames. Starts the agent stream if no one else is getting frames;
  /// otherwise just joins them. A viewer who was getting video is switched
  /// over. Throws if the device's agent isn't connected.
  async startViewing(device: OrgDevice, viewer: Viewer): Promise<void> {
    const existing = sessions.get(device.id);
    if (existing) {
      const current = existing.viewers.get(viewer.socketId);
      // A repeated start from a tab that already gets frames changes nothing.
      if (current && current.videoId === null && existing.framesOn) return;
      const previousId = current?.videoId;
      if (current) current.videoId = null;
      else existing.viewers.set(viewer.socketId, { actor: viewer.actor, joinedAt: Date.now(), videoId: null });

      if (previousId) (await findAgentSocket(device.id))?.emit("video:stop", { viewId: previousId });
      if (!existing.framesOn) {
        existing.framesOn = true;
        const agentSocket = await findAgentSocket(device.id);
        // Everyone getting frames may have left during the lookups.
        if (existing.framesOn) agentSocket?.emit("stream:start", framesRequest(existing.sessionId));
      }
      if (!current) await auditStart(existing.device, viewer.actor);
      return;
    }

    // Reserve the session slot synchronously, before the await below, so two
    // near-simultaneous stream:start calls for the same device can't both see
    // no session and start two competing ones. A second caller now finds this
    // reservation and just joins it. If reaching the agent fails, the
    // reservation is rolled back (only if still ours) so a failed start
    // doesn't leave the device's stream wedged "active" forever.
    const sessionId = randomUUID();
    const auditDevice = auditDeviceOf(device);
    sessions.set(device.id, {
      device: auditDevice,
      sessionId,
      framesOn: true,
      viewers: new Map([[viewer.socketId, { actor: viewer.actor, joinedAt: Date.now(), videoId: null }]]),
    });

    try {
      const agentSocket = await connectedAgentFor(device, "start a live view");
      agentSocket.emit("stream:start", framesRequest(sessionId));
      broadcastStreamState(device.orgId, device.id, true, sessionId);
      logger.info(`Live view started for device ${device.id} (session ${sessionId}) by viewer ${viewer.socketId}`);
    } catch (err) {
      if (sessions.get(device.id)?.sessionId === sessionId) {
        sessions.delete(device.id);
      }
      await auditStart(auditDevice, viewer.actor, err);
      throw err;
    }
    await auditStart(auditDevice, viewer.actor);
  },

  /// Whether this socket is currently a viewer of this device's live view -
  /// the gate for per-session actions like annotations, which were already
  /// authorized when the viewer joined.
  isViewing(deviceId: string, viewerSocketId: string): boolean {
    return sessions.get(deviceId)?.viewers.has(viewerSocketId) ?? false;
  },

  /// Every live view this socket is currently watching, with the device's
  /// organization - for re-checking that it is still allowed to.
  viewedBy(viewerSocketId: string): { deviceId: string; orgId: string }[] {
    return [...sessions.entries()]
      .filter(([, session]) => session.viewers.has(viewerSocketId))
      .map(([deviceId, session]) => ({ deviceId, orgId: session.device.orgId }));
  },

  /// A viewer leaves one device's live view: their video is closed, and
  /// the agent's frames are stopped once nobody is left to receive them, so
  /// the laptop never captures what no one is watching.
  async stopViewing(deviceId: string, viewerSocketId: string, reason: ViewEndReason): Promise<void> {
    const session = sessions.get(deviceId);
    const viewer = session?.viewers.get(viewerSocketId);
    if (!session || !viewer) return;
    session.viewers.delete(viewerSocketId);
    const audited = auditEnd(session.device, viewer, reason);
    if (endIfEmpty(session)) logger.info(`Live view stopped for device ${deviceId} (session ${session.sessionId})`);
    if (viewer.videoId) (await findAgentSocket(deviceId))?.emit("video:stop", { viewId: viewer.videoId });
    await streamService.stopFramesIfUnwatched(session);
    await audited;
  },

  /// A dashboard socket disconnected: remove it from every live view it was
  /// watching.
  async stopViewingEverywhere(viewerSocketId: string): Promise<void> {
    const watched = [...sessions.entries()]
      .filter(([, session]) => session.viewers.has(viewerSocketId))
      .map(([deviceId]) => deviceId);
    await Promise.all(watched.map((deviceId) => streamService.stopViewing(deviceId, viewerSocketId, "DASHBOARD_CLOSED")));
  },

  /// Relays one binary frame from a device's agent to that device's viewers.
  /// The 36-byte session-id prefix is stripped and validated; a frame whose
  /// session is no longer the device's active one (a straggler after stop)
  /// is dropped rather than shown.
  handleAgentFrame(deviceId: string, framed: Buffer): void {
    const session = sessions.get(deviceId);
    if (!session) return;
    if (framed.length < SESSION_ID_PREFIX_LENGTH) {
      logger.error(`Received malformed stream:frame from device ${deviceId} (too short)`);
      return;
    }
    const sessionId = framed.toString("utf8", 0, SESSION_ID_PREFIX_LENGTH);
    if (sessionId !== session.sessionId) return;

    broadcastStreamFrame(deviceId, framed.subarray(SESSION_ID_PREFIX_LENGTH));
  },

  /// Forwards (already-validated) annotation shapes to the device agent's
  /// display-only overlay.
  async forwardAnnotation(deviceId: string, shapes: AnnotationUpdate["shapes"]): Promise<void> {
    const agentSocket = await findAgentSocket(deviceId);
    agentSocket?.emit("annotation:update", { shapes });
  },

  async clearAnnotation(deviceId: string): Promise<void> {
    const agentSocket = await findAgentSocket(deviceId);
    agentSocket?.emit("annotation:clear");
  },

  /// Called when a device's agent socket drops - its stream is dead, so its
  /// session is reset and the next viewer request starts a fresh one. Other
  /// devices' sessions are untouched.
  handleAgentDisconnected(deviceId: string): void {
    streamService.endSession(deviceId, "DEVICE_OFFLINE");
  },

  /// Ends a device's live view for every viewer at once, recording `reason`
  /// for each. Does nothing if no session is active.
  endSession(deviceId: string, reason: "DEVICE_OFFLINE" | "DEVICE_REMOVED"): void {
    const session = sessions.get(deviceId);
    if (!session) return;
    sessions.delete(deviceId);
    stopVideoLeasesIfIdle();
    broadcastStreamState(session.device.orgId, deviceId, false, null);
    logger.info(`Live view for device ${deviceId} ended (${reason}, session ${session.sessionId})`);
    for (const viewer of session.viewers.values()) void auditEnd(session.device, viewer, reason);
  },
};
