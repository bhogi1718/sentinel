import { apiClient } from "./client";
import { devicePath, orgPath, type DeviceRef } from "./paths";

export interface Program {
  name: string;
  version: string | null;
  publisher: string | null;
}

export interface DeviceInventory {
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  cpuName: string | null;
  cpuCores: number | null;
  memoryBytes: number | null;
  osName: string | null;
  osVersion: string | null;
  osBuild: string | null;
  disks: { model: string | null; sizeBytes: number | null }[];
  collectedAt: string;
  programs: Program[];
}

export interface ProgramMatch extends Program {
  devices: { id: string; name: string }[];
}

export const inventoryApi = {
  /// Null until the laptop's agent has reported once.
  async forDevice(ref: DeviceRef): Promise<DeviceInventory | null> {
    const response = await apiClient.get<{ success: true; data: DeviceInventory | null }>(`${devicePath(ref)}/inventory`);
    return response.data.data;
  },

  async searchPrograms(orgId: string, q: string): Promise<ProgramMatch[]> {
    const response = await apiClient.get<{ success: true; data: ProgramMatch[] }>(`${orgPath(orgId)}/programs`, { params: { q } });
    return response.data.data;
  },
};
