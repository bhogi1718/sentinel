import { apiClient } from "./client";
import { devicePath, type DeviceRef } from "./paths";

export interface WindowsService {
  name: string;
  displayName: string | null;
  state: string;
  startType: string | null;
}

export type ServiceAction = "start" | "stop" | "restart";

export const servicesApi = {
  async list(ref: DeviceRef): Promise<WindowsService[]> {
    const response = await apiClient.get<{ success: true; data: WindowsService[] }>(`${devicePath(ref)}/services`);
    return response.data.data;
  },

  async control(ref: DeviceRef, name: string, action: ServiceAction): Promise<{ state: string | null }> {
    const response = await apiClient.post<{ success: true; data: { state: string | null } }>(
      `${devicePath(ref)}/services/${encodeURIComponent(name)}/${action}`,
    );
    return response.data.data;
  },
};
