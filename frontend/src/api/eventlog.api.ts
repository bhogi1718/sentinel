import { apiClient } from "./client";
import { devicePath, type DeviceRef } from "./paths";

export interface WindowsEvent {
  time: string;
  level: string | null;
  provider: string | null;
  id: number;
  message: string | null;
}

export type EventLogName = "Application" | "System";
export type EventLevel = "all" | "error" | "warning" | "information";

export interface EventLogQuery {
  log: EventLogName;
  level: EventLevel;
  hours: number;
}

export const eventLogApi = {
  async read(ref: DeviceRef, query: EventLogQuery): Promise<WindowsEvent[]> {
    const response = await apiClient.get<{ success: true; data: WindowsEvent[] }>(`${devicePath(ref)}/event-log`, {
      params: { ...query, limit: 200 },
    });
    return response.data.data;
  },
};
