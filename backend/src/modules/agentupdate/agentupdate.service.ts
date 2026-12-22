import { randomUUID } from "crypto";
import { z } from "zod";
import { ApiError } from "../../common/ApiError";
import { DeviceBoundRequest, settlePending } from "../../realtime/pendingRequests";
import { connectedAgentFor } from "../device/agentConnection";
import { OrgDevice } from "../device/device.types";
import { updateTickets } from "./downloadTickets";
import { isNewer, releaseSource, UPDATE_FILES, updatesConfigured } from "./releaseSource";
import { updateResponseSchema } from "./agentupdate.validation";

/// The agent downloads two executables before it answers.
const UPDATE_TIMEOUT_MS = 180_000;

export interface UpdateStatus {
  /// The server has a release source configured.
  configured: boolean;
  currentVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
}

interface PendingUpdate extends DeviceBoundRequest {
  resolve: (version: string) => void;
  reject: (error: Error) => void;
}

const pendingUpdates = new Map<string, PendingUpdate>();

export const agentUpdateService = {
  async status(device: OrgDevice): Promise<UpdateStatus> {
    const release = await releaseSource.latest();
    return {
      configured: updatesConfigured(),
      currentVersion: device.agentVersion,
      latestVersion: release?.version ?? null,
      updateAvailable: release !== null && isNewer(device.agentVersion, release.version),
    };
  },

  /// Hands the agent the signed manifest and one-time links; resolves with
  /// the version once the agent has verified, downloaded and staged it (the
  /// service then restarts by itself).
  async update(device: OrgDevice, origin: string): Promise<string> {
    if (!updatesConfigured()) throw ApiError.conflict("Agent updates are not set up on this server");
    const release = await releaseSource.latest();
    if (!release) throw ApiError.conflict("There is no signed agent release to install");
    if (!isNewer(device.agentVersion, release.version)) throw ApiError.conflict("This agent is already up to date");

    const agentSocket = await connectedAgentFor(device, "update the agent");
    const requestId = randomUUID();
    const downloads: Record<string, string> = {};
    for (const name of UPDATE_FILES) {
      downloads[name] = `${origin}/api/agent-updates/download/${updateTickets.issue(device.id, name, release.assets[name])}`;
    }

    return new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingUpdates.delete(requestId);
        reject(ApiError.conflict("No response from agent"));
      }, UPDATE_TIMEOUT_MS);

      pendingUpdates.set(requestId, { deviceId: device.id, resolve, reject, timeout });
      agentSocket.emit("update:request", { requestId, manifest: release.manifest, signature: release.signature, downloads });
    });
  },

  resolve(fromDeviceId: string, payload: z.infer<typeof updateResponseSchema>): void {
    const request = settlePending(pendingUpdates, payload.requestId, fromDeviceId);
    if (!request) return;
    if (!payload.success) {
      request.reject(ApiError.badRequest(payload.error ?? "The agent could not install the update"));
      return;
    }
    request.resolve(payload.version ?? "");
  },
};
