import { randomUUID } from "crypto";
import { z } from "zod";
import { ApiError } from "../../common/ApiError";
import { DeviceBoundRequest, settlePending } from "../../realtime/pendingRequests";
import { connectedAgentFor } from "../device/agentConnection";
import { OrgDevice } from "../device/device.types";
import { EventLogParams, eventLogResponseSchema } from "./eventlog.validation";

const TIMEOUT_MS = 40_000;

export interface WindowsEvent {
  time: string;
  level: string | null;
  provider: string | null;
  id: number;
  message: string | null;
}

interface PendingEventLog extends DeviceBoundRequest {
  resolve: (events: WindowsEvent[]) => void;
  reject: (error: Error) => void;
}

// Same plain-event-plus-reply pattern as services and processes.
const pending = new Map<string, PendingEventLog>();

export const eventLogService = {
  async read(device: OrgDevice, params: EventLogParams): Promise<WindowsEvent[]> {
    const agentSocket = await connectedAgentFor(device, "read the event log");
    const requestId = randomUUID();

    return new Promise<WindowsEvent[]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(requestId);
        reject(ApiError.conflict("No response from agent"));
      }, TIMEOUT_MS);

      pending.set(requestId, { deviceId: device.id, resolve, reject, timeout });
      agentSocket.emit("eventlog:request", { requestId, ...params });
    });
  },

  resolve(fromDeviceId: string, payload: z.infer<typeof eventLogResponseSchema>): void {
    const request = settlePending(pending, payload.requestId, fromDeviceId);
    if (!request) return;
    if (payload.error || !payload.events) {
      request.reject(ApiError.conflict(payload.error ?? "The agent could not read the event log"));
      return;
    }
    request.resolve(
      payload.events.map((e) => ({
        time: e.time,
        level: e.level || null,
        provider: e.provider || null,
        id: e.id,
        message: e.message || null,
      })),
    );
  },
};
