import { apiClient } from "./client";
import { devicePath, orgPath, type DeviceRef } from "./paths";

export interface Device {
  id: string;
  orgId: string;
  name: string;
  isOnline: boolean;
  lastSeenAt: string | null;
  agentVersion: string | null;
  /// Set while the laptop is marked missing.
  lostAt: string | null;
  lostMessage: string | null;
  lostContact: string | null;
  createdAt: string;
}

/// A code an agent exchanges for a new device and its token. The code is
/// returned exactly once, at creation - the server keeps only its hash.
export interface PairingCode {
  id: string;
  code: string;
  deviceName: string;
  expiresAt: string;
}

export const deviceApi = {
  async list(orgId: string): Promise<Device[]> {
    const response = await apiClient.get<{ success: true; data: Device[] }>(`${orgPath(orgId)}/devices`);
    return response.data.data;
  },

  async get(ref: DeviceRef): Promise<Device> {
    const response = await apiClient.get<{ success: true; data: Device }>(devicePath(ref));
    return response.data.data;
  },

  async createPairingCode(orgId: string, name: string): Promise<PairingCode> {
    const response = await apiClient.post<{ success: true; data: PairingCode }>(`${orgPath(orgId)}/devices/pairing-codes`, { name });
    return response.data.data;
  },

  async cancelPairingCode(orgId: string, pairingCodeId: string): Promise<void> {
    await apiClient.delete(`${orgPath(orgId)}/devices/pairing-codes/${pairingCodeId}`);
  },

  /// Lock the laptop and show a message. `delivered` is false when it is off:
  /// it is told the next time it connects.
  async markLost(ref: DeviceRef, input: { message: string; contact: string }): Promise<{ delivered: boolean }> {
    const response = await apiClient.put<{ success: true; data: { delivered: boolean } }>(`${devicePath(ref)}/lost-mode`, input);
    return response.data.data;
  },

  async markFound(ref: DeviceRef): Promise<{ delivered: boolean }> {
    const response = await apiClient.delete<{ success: true; data: { delivered: boolean } }>(`${devicePath(ref)}/lost-mode`);
    return response.data.data;
  },

  async remove(ref: DeviceRef): Promise<void> {
    await apiClient.delete(devicePath(ref));
  },
};
