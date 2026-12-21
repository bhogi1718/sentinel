import { randomUUID } from "crypto";
import { z } from "zod";
import { ApiError } from "../../common/ApiError";
import { DeviceBoundRequest, settlePending } from "../../realtime/pendingRequests";
import { connectedAgentFor } from "../device/agentConnection";
import { OrgDevice } from "../device/device.types";
import { serviceControlResponseSchema, servicesListResponseSchema, ServiceControlParams } from "./winservice.validation";

const LIST_TIMEOUT_MS = 40_000;
/// The agent gives a service 60 s to change state.
const CONTROL_TIMEOUT_MS = 70_000;

export interface WindowsService {
  name: string;
  displayName: string | null;
  state: string;
  startType: string | null;
}

export interface ServiceControlResult {
  state: string | null;
}

interface PendingList extends DeviceBoundRequest {
  resolve: (services: WindowsService[]) => void;
  reject: (error: Error) => void;
}

interface PendingControl extends DeviceBoundRequest {
  resolve: (result: ServiceControlResult) => void;
  reject: (error: Error) => void;
}

// Same plain-event-plus-reply pattern as processes and metrics (see
// process.service.ts for why).
const pendingLists = new Map<string, PendingList>();
const pendingControls = new Map<string, PendingControl>();

export const winServiceService = {
  async list(device: OrgDevice): Promise<WindowsService[]> {
    const agentSocket = await connectedAgentFor(device, "list services");
    const requestId = randomUUID();

    return new Promise<WindowsService[]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingLists.delete(requestId);
        reject(ApiError.conflict("No response from agent"));
      }, LIST_TIMEOUT_MS);

      pendingLists.set(requestId, { deviceId: device.id, resolve, reject, timeout });
      agentSocket.emit("services:list:request", { requestId });
    });
  },

  async control(device: OrgDevice, { name, action }: ServiceControlParams): Promise<ServiceControlResult> {
    const agentSocket = await connectedAgentFor(device, "control services");
    const requestId = randomUUID();

    return new Promise<ServiceControlResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingControls.delete(requestId);
        reject(ApiError.conflict("No response from agent"));
      }, CONTROL_TIMEOUT_MS);

      pendingControls.set(requestId, { deviceId: device.id, resolve, reject, timeout });
      agentSocket.emit("services:control:request", { requestId, name, action });
    });
  },

  resolveList(fromDeviceId: string, payload: z.infer<typeof servicesListResponseSchema>): void {
    const request = settlePending(pendingLists, payload.requestId, fromDeviceId);
    if (!request) return;
    if (payload.error || !payload.services) {
      request.reject(ApiError.conflict(payload.error ?? "The agent could not list the services"));
      return;
    }
    request.resolve(
      payload.services.map((s) => ({ name: s.name, displayName: s.displayName ?? null, state: s.state, startType: s.startType ?? null })),
    );
  },

  resolveControl(fromDeviceId: string, payload: z.infer<typeof serviceControlResponseSchema>): void {
    const request = settlePending(pendingControls, payload.requestId, fromDeviceId);
    if (!request) return;
    if (!payload.success) {
      // The reason is Windows' own wording ("Cannot open X service...").
      request.reject(ApiError.badRequest(payload.error ?? "The service could not be changed"));
      return;
    }
    request.resolve({ state: payload.state ?? null });
  },
};
