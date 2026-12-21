import { apiClient } from "./client";
import { devicePath, type DeviceRef } from "./paths";
import { API_BASE_URL } from "@/lib/apiConfig";

export interface FileEntry {
  name: string;
  isDirectory: boolean;
  sizeBytes: number;
  modifiedAt: string;
}

export const fileApi = {
  async list(ref: DeviceRef, path: string): Promise<FileEntry[]> {
    const response = await apiClient.get<{ success: true; data: FileEntry[] }>(`${devicePath(ref)}/files`, {
      params: { path },
    });
    return response.data.data;
  },

  /// Downloads are plain browser navigation, which can't attach an
  /// Authorization header. So the page first asks for a ticket - one file,
  /// one use, one minute - and the navigation carries that instead of the
  /// access token.
  async downloadUrl(ref: DeviceRef, path: string): Promise<string> {
    const response = await apiClient.post<{ success: true; data: { ticket: string } }>(
      `${devicePath(ref)}/files/download-ticket`,
      { path },
    );
    const params = new URLSearchParams({ ticket: response.data.data.ticket });
    return `${API_BASE_URL}/api${devicePath(ref)}/files/download?${params.toString()}`;
  },
};
