import { apiClient } from "./client";
import { devicePath, type DeviceRef } from "./paths";

export interface AgentUpdateStatus {
  configured: boolean;
  currentVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
}

export const agentUpdateApi = {
  async status(ref: DeviceRef): Promise<AgentUpdateStatus> {
    const response = await apiClient.get<{ success: true; data: AgentUpdateStatus }>(`${devicePath(ref)}/agent-update`);
    return response.data.data;
  },

  /// Resolves once the agent has verified and staged the update; the service
  /// then restarts and reconnects as the new version.
  async update(ref: DeviceRef): Promise<string> {
    const response = await apiClient.post<{ success: true; data: { version: string } }>(`${devicePath(ref)}/agent-update`);
    return response.data.data.version;
  },
};
