import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../realtime/socket", () => ({
  findAgentSocket: vi.fn(),
  broadcastStreamFrame: vi.fn(),
  broadcastStreamState: vi.fn(),
}));
vi.mock("../audit/audit.repository", () => ({
  auditRepository: { create: vi.fn() },
}));

import { broadcastStreamFrame, broadcastStreamState, findAgentSocket } from "../../realtime/socket";
import { auditRepository } from "../audit/audit.repository";
import { OrgDevice } from "../device/device.types";
import { MAX_VIDEO_VIEWERS, streamService, Viewer } from "./stream.service";

const mockedFindAgentSocket = vi.mocked(findAgentSocket, true);
const mockedFrame = vi.mocked(broadcastStreamFrame, true);
const mockedState = vi.mocked(broadcastStreamState, true);
const mockedAuditCreate = vi.mocked(auditRepository.create, true);

function device(id: string, orgId: string): OrgDevice {
  return { id, orgId, name: id, isOnline: true, lastSeenAt: null, agentVersion: null, createdAt: new Date() };
}

const DEVICE_A = device("device-a", "org-1");
const DEVICE_B = device("device-b", "org-2");

/// A dashboard socket, watching as the member of the same name.
function viewer(socketId: string): Viewer {
  return { socketId, actor: { id: `user-${socketId}`, email: `${socketId}@example.com` } };
}

/// The audit entries written so far, as [action, actor id, device id, detail].
function auditTrail() {
  return mockedAuditCreate.mock.calls.map(([entry]) => [entry.action, entry.outcome, entry.actor.id, entry.device.id, entry.detail]);
}

const agents: Record<string, { emit: ReturnType<typeof vi.fn>; data: { supportsVideo: boolean } }> = {};

/// The session id the service told a device's agent to stream under.
function sessionIdOf(deviceId: string): string {
  const call = agents[deviceId].emit.mock.calls.find(([event]) => event === "stream:start") as
    | [string, { sessionId: string }]
    | undefined;
  if (!call) throw new Error(`no stream:start sent to ${deviceId}`);
  return call[1].sessionId;
}

function frame(sessionId: string, payload: string): Buffer {
  return Buffer.concat([Buffer.from(sessionId, "utf8"), Buffer.from(payload)]);
}

beforeEach(() => {
  vi.clearAllMocks();
  agents[DEVICE_A.id] = { emit: vi.fn(), data: { supportsVideo: true } };
  agents[DEVICE_B.id] = { emit: vi.fn(), data: { supportsVideo: true } };
  mockedFindAgentSocket.mockImplementation((deviceId: string) => Promise.resolve(agents[deviceId] as never));
});

afterEach(() => {
  // Sessions live at module scope; end any a test left running.
  streamService.handleAgentDisconnected(DEVICE_A.id);
  streamService.handleAgentDisconnected(DEVICE_B.id);
});

describe("streamService: per-device sessions", () => {
  it("runs independent sessions for different devices, each started on its own agent", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-2"));

    expect(sessionIdOf(DEVICE_A.id)).not.toBe(sessionIdOf(DEVICE_B.id));
    expect(mockedState).toHaveBeenCalledWith(DEVICE_A.orgId, DEVICE_A.id, true, sessionIdOf(DEVICE_A.id));
    expect(mockedState).toHaveBeenCalledWith(DEVICE_B.orgId, DEVICE_B.id, true, sessionIdOf(DEVICE_B.id));
  });

  it("relays a device's frames only to that device's viewers", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-2"));

    streamService.handleAgentFrame(DEVICE_A.id, frame(sessionIdOf(DEVICE_A.id), "jpeg-a"));

    expect(mockedFrame).toHaveBeenCalledTimes(1);
    expect(mockedFrame).toHaveBeenCalledWith(DEVICE_A.id, Buffer.from("jpeg-a"));
  });

  it("drops a frame that carries another device's session id", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-2"));

    // Agent B sending a frame tagged with A's session must not reach anyone.
    streamService.handleAgentFrame(DEVICE_B.id, frame(sessionIdOf(DEVICE_A.id), "spoofed"));

    expect(mockedFrame).not.toHaveBeenCalled();
  });

  it("joins an existing session instead of starting a second one", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_A, viewer("viewer-2"));

    const starts = agents[DEVICE_A.id].emit.mock.calls.filter(([event]) => event === "stream:start");
    expect(starts).toHaveLength(1);
    expect(streamService.isViewing(DEVICE_A.id, "viewer-2")).toBe(true);
  });

  it("stops a device's agent only when its last viewer leaves, leaving other devices streaming", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_A, viewer("viewer-2"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-3"));

    await streamService.stopViewing(DEVICE_A.id, "viewer-1", "STOPPED");
    expect(agents[DEVICE_A.id].emit).not.toHaveBeenCalledWith("stream:stop", expect.anything());

    await streamService.stopViewing(DEVICE_A.id, "viewer-2", "STOPPED");
    expect(agents[DEVICE_A.id].emit).toHaveBeenCalledWith("stream:stop", { sessionId: expect.any(String) as string });
    expect(agents[DEVICE_B.id].emit).not.toHaveBeenCalledWith("stream:stop", expect.anything());
    expect(streamService.isViewing(DEVICE_B.id, "viewer-3")).toBe(true);
  });

  it("ignores a stop from a socket that wasn't viewing that device", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));

    await streamService.stopViewing(DEVICE_A.id, "someone-else", "STOPPED");

    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(true);
    expect(agents[DEVICE_A.id].emit).not.toHaveBeenCalledWith("stream:stop", expect.anything());
  });

  it("removes a disconnected viewer from every device it was watching", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-1"));

    await streamService.stopViewingEverywhere("viewer-1");

    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(false);
    expect(streamService.isViewing(DEVICE_B.id, "viewer-1")).toBe(false);
  });

  it("ends only the disconnected agent's session", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-2"));

    streamService.handleAgentDisconnected(DEVICE_A.id);

    expect(mockedState).toHaveBeenCalledWith(DEVICE_A.orgId, DEVICE_A.id, false, null);
    expect(mockedState).not.toHaveBeenCalledWith(DEVICE_B.orgId, DEVICE_B.id, false, null);
    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(false);
    expect(streamService.isViewing(DEVICE_B.id, "viewer-2")).toBe(true);
  });

  it("rolls back the session when the agent can't be reached", async () => {
    mockedFindAgentSocket.mockResolvedValue(undefined);

    await expect(streamService.startViewing(DEVICE_A, viewer("viewer-1"))).rejects.toThrow();

    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(false);
  });
});

/// Everything the service sent a device's agent under one event name.
function sent(deviceId: string, event: string): Record<string, unknown>[] {
  return agents[deviceId].emit.mock.calls.filter(([name]) => name === event).map(([, payload]) => payload as Record<string, unknown>);
}

/// Has the device's agent answer every video offer: with `error`, or with an
/// answer naming the view.
function answerOffers(deviceId: string, error?: string) {
  agents[deviceId].emit.mockImplementation((event: string, payload: { viewId: string }) => {
    if (event !== "video:offer") return;
    const reply = error ? { viewId: payload.viewId, error } : { viewId: payload.viewId, sdp: `v=0 answer ${payload.viewId}` };
    queueMicrotask(() => streamService.resolveVideoAnswer(deviceId, reply));
  });
}

describe("streamService: live video", () => {
  it("passes the viewer's offer to the agent and its answer back, without starting frames", async () => {
    answerOffers(DEVICE_A.id);

    const answer = await streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");

    const [offer] = sent(DEVICE_A.id, "video:offer");
    expect(offer).toMatchObject({ sdp: "v=0 offer", iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] });
    expect(answer).toBe(`v=0 answer ${String(offer.viewId)}`);
    expect(sent(DEVICE_A.id, "stream:start")).toEqual([]);
    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(true);
    expect(mockedState).toHaveBeenCalledWith(DEVICE_A.orgId, DEVICE_A.id, true, expect.any(String));
  });

  it("refuses an agent that can't send video", async () => {
    agents[DEVICE_A.id].data.supportsVideo = false;

    await expect(streamService.videoConfig(DEVICE_A)).rejects.toThrow("can't send video");
    await expect(streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer")).rejects.toThrow("can't send video");
    expect(sent(DEVICE_A.id, "video:offer")).toEqual([]);
  });

  it("ignores an answer from another device's agent", async () => {
    agents[DEVICE_A.id].emit.mockImplementation((event: string, payload: { viewId: string }) => {
      if (event !== "video:offer") return;
      queueMicrotask(() => {
        streamService.resolveVideoAnswer(DEVICE_B.id, { viewId: payload.viewId, sdp: "v=0 forged" });
        streamService.resolveVideoAnswer(DEVICE_A.id, { viewId: payload.viewId, sdp: "v=0 real" });
      });
    });

    await expect(streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer")).resolves.toBe("v=0 real");
  });

  it("tells the agent to close a viewer's video when they leave, and only theirs", async () => {
    answerOffers(DEVICE_A.id);
    await streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");
    await streamService.startVideo(DEVICE_A, viewer("viewer-2"), "v=0 offer");
    const [first] = sent(DEVICE_A.id, "video:offer");

    await streamService.stopViewing(DEVICE_A.id, "viewer-1", "ACCESS_REVOKED");

    expect(sent(DEVICE_A.id, "video:stop")).toEqual([{ viewId: first.viewId }]);
    expect(streamService.isViewing(DEVICE_A.id, "viewer-2")).toBe(true);
  });

  it("keeps telling the agent which views are allowed, dropping one as soon as its viewer leaves", async () => {
    vi.useFakeTimers();
    try {
      answerOffers(DEVICE_A.id);
      await streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");
      await streamService.startVideo(DEVICE_A, viewer("viewer-2"), "v=0 offer");
      const [first, second] = sent(DEVICE_A.id, "video:offer").map((offer) => offer.viewId);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent(DEVICE_A.id, "video:lease")).toEqual([{ viewIds: [first, second] }]);

      await streamService.stopViewing(DEVICE_A.id, "viewer-1", "STOPPED");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent(DEVICE_A.id, "video:lease").at(-1)).toEqual({ viewIds: [second] });

      await streamService.stopViewing(DEVICE_A.id, "viewer-2", "STOPPED");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sent(DEVICE_A.id, "video:lease")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves nothing behind when the agent can't start video, so frames can start instead", async () => {
    answerOffers(DEVICE_A.id, "no capturer");

    await expect(streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer")).rejects.toThrow("no capturer");
    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(false);

    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    expect(sent(DEVICE_A.id, "stream:start")).toHaveLength(1);
    expect(auditTrail().map(([action, outcome]) => [action, outcome])).toEqual([["LIVE_VIEW_STARTED", "SUCCESS"]]);
  });

  it("gives up on an agent that never answers, and tells it to stop", async () => {
    vi.useFakeTimers();
    try {
      const start = streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");
      const outcome = expect(start).rejects.toThrow("No response from agent");
      await vi.advanceTimersByTimeAsync(12_000);
      await outcome;
      expect(sent(DEVICE_A.id, "video:stop")).toHaveLength(1);
      expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't hand over an answer to someone who left while it was on its way", async () => {
    const start = streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");
    const outcome = expect(start).rejects.toThrow("stopped");
    await vi.waitFor(() => expect(sent(DEVICE_A.id, "video:offer")).toHaveLength(1));
    const viewId = String(sent(DEVICE_A.id, "video:offer")[0].viewId);

    await streamService.stopViewing(DEVICE_A.id, "viewer-1", "STOPPED");
    streamService.resolveVideoAnswer(DEVICE_A.id, { viewId, sdp: "v=0 answer" });

    await outcome;
    expect(sent(DEVICE_A.id, "video:stop")).toContainEqual({ viewId });
    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(false);
  });

  it("switches a viewer from video to frames as one continuous viewing", async () => {
    answerOffers(DEVICE_A.id);
    await streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");

    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));

    expect(sent(DEVICE_A.id, "video:stop")).toHaveLength(1);
    expect(sent(DEVICE_A.id, "stream:start")).toHaveLength(1);
    expect(auditTrail()).toHaveLength(1);
  });

  it("runs frames only while someone needs them", async () => {
    answerOffers(DEVICE_A.id);
    await streamService.startVideo(DEVICE_A, viewer("viewer-1"), "v=0 offer");
    await streamService.startViewing(DEVICE_A, viewer("viewer-2"));
    expect(sent(DEVICE_A.id, "stream:start")).toHaveLength(1);

    await streamService.stopViewing(DEVICE_A.id, "viewer-2", "STOPPED");

    expect(sent(DEVICE_A.id, "stream:stop")).toHaveLength(1);
    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(true);
    expect(mockedState).not.toHaveBeenCalledWith(DEVICE_A.orgId, DEVICE_A.id, false, null);
  });

  it("limits how many people can have video at once", async () => {
    answerOffers(DEVICE_A.id);
    for (let i = 0; i < MAX_VIDEO_VIEWERS; i++) await streamService.startVideo(DEVICE_A, viewer(`viewer-${i}`), "v=0 offer");

    await expect(streamService.startVideo(DEVICE_A, viewer("one-too-many"), "v=0 offer")).rejects.toThrow("Too many");
    // Reconnecting an existing viewer doesn't count as another.
    await expect(streamService.startVideo(DEVICE_A, viewer("viewer-0"), "v=0 offer")).resolves.toContain("answer");
  });
});

describe("streamService: audit trail", () => {
  it("records each viewer's start, once, against the device they watched", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_A, viewer("viewer-2"));
    // The same tab asking again joins nothing new.
    await streamService.startViewing(DEVICE_A, viewer("viewer-2"));

    expect(auditTrail()).toEqual([
      ["LIVE_VIEW_STARTED", "SUCCESS", "user-viewer-1", DEVICE_A.id, undefined],
      ["LIVE_VIEW_STARTED", "SUCCESS", "user-viewer-2", DEVICE_A.id, undefined],
    ]);
  });

  it("records each viewer's end with why and how long they watched", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_B, viewer("viewer-1"));
    mockedAuditCreate.mockClear();

    await streamService.stopViewing(DEVICE_A.id, "viewer-1", "STOPPED");
    await streamService.stopViewingEverywhere("viewer-1");

    expect(auditTrail()).toEqual([
      ["LIVE_VIEW_ENDED", "SUCCESS", "user-viewer-1", DEVICE_A.id, { reason: "STOPPED", durationSeconds: 0 }],
      ["LIVE_VIEW_ENDED", "SUCCESS", "user-viewer-1", DEVICE_B.id, { reason: "DASHBOARD_CLOSED", durationSeconds: 0 }],
    ]);
  });

  it("records an end for every viewer when the device goes offline", async () => {
    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));
    await streamService.startViewing(DEVICE_A, viewer("viewer-2"));
    mockedAuditCreate.mockClear();

    streamService.handleAgentDisconnected(DEVICE_A.id);

    expect(auditTrail().map(([action, , actor, , detail]) => [action, actor, (detail as { reason: string }).reason])).toEqual([
      ["LIVE_VIEW_ENDED", "user-viewer-1", "DEVICE_OFFLINE"],
      ["LIVE_VIEW_ENDED", "user-viewer-2", "DEVICE_OFFLINE"],
    ]);
  });

  it("records a start that failed, and no end for it", async () => {
    mockedFindAgentSocket.mockResolvedValue(undefined);

    await expect(streamService.startViewing(DEVICE_A, viewer("viewer-1"))).rejects.toThrow();
    await streamService.stopViewing(DEVICE_A.id, "viewer-1", "STOPPED");

    expect(auditTrail()).toEqual([
      ["LIVE_VIEW_STARTED", "FAILURE", "user-viewer-1", DEVICE_A.id, { error: expect.any(String) as string }],
    ]);
  });

  it("keeps the live view running when the audit log can't be written", async () => {
    mockedAuditCreate.mockRejectedValue(new Error("database down"));

    await streamService.startViewing(DEVICE_A, viewer("viewer-1"));

    expect(streamService.isViewing(DEVICE_A.id, "viewer-1")).toBe(true);
  });
});
