import { apiClient } from "./client";
import { orgPath } from "./paths";

export interface IntegrationStatus {
  telegram: { connected: boolean };
  /// Only the host of a saved webhook is ever returned; the rest is its secret.
  /// available: the server can send email; recipients: confirmed Owners and Admins.
  email: { available: boolean; enabled: boolean; recipients: number };
  webhook: { connected: boolean; host?: string; kind?: "discord" | "generic" };
}

export const settingsApi = {
  async getIntegrationStatus(orgId: string): Promise<IntegrationStatus> {
    const response = await apiClient.get<{ success: true; data: IntegrationStatus }>(
      `${orgPath(orgId)}/settings/integrations`,
    );
    return response.data.data;
  },

  async connectTelegram(orgId: string, botToken: string, chatId: string): Promise<void> {
    await apiClient.post(`${orgPath(orgId)}/settings/integrations/telegram`, { botToken, chatId });
  },

  async connectWebhook(orgId: string, url: string): Promise<void> {
    await apiClient.post(`${orgPath(orgId)}/settings/integrations/webhook`, { url });
  },

  async setEmailAlerts(orgId: string, enabled: boolean): Promise<void> {
    await apiClient.put(`${orgPath(orgId)}/settings/integrations/email`, { enabled });
  },

  async disconnectWebhook(orgId: string): Promise<void> {
    await apiClient.delete(`${orgPath(orgId)}/settings/integrations/webhook`);
  },

  async disconnectTelegram(orgId: string): Promise<void> {
    await apiClient.delete(`${orgPath(orgId)}/settings/integrations/telegram`);
  },
};
