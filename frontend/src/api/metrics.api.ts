import { apiClient } from "./client";
import { devicePath, type DeviceRef } from "./paths";

export interface SystemMetrics {
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  batteryPercent: number | null;
  networkDownloadBytesPerSec: number;
  networkUploadBytesPerSec: number;
  networkTotalReceivedBytes: number;
  networkTotalTransmittedBytes: number;
  pingMs: number | null;
}

export type HistoryRange = "1h" | "6h" | "24h" | "7d";

export interface MetricPoint {
  at: string;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  batteryPercent: number | null;
}

export const metricsApi = {
  async history(ref: DeviceRef, range: HistoryRange): Promise<MetricPoint[]> {
    const response = await apiClient.get<{ success: true; data: MetricPoint[] }>(`${devicePath(ref)}/metrics/history`, {
      params: { range },
    });
    return response.data.data;
  },

  async get(ref: DeviceRef): Promise<SystemMetrics> {
    const response = await apiClient.get<{ success: true; data: SystemMetrics }>(`${devicePath(ref)}/metrics`);
    return response.data.data;
  },
};
