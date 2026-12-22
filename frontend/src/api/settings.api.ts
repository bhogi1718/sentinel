import { apiClient } from "./client";
import { orgPath } from "./paths";

export interface IntegrationStatus {
  telegram: { connected: boolean };
  /// Only the host of a saved webhook is ever returned; the rest is its secret.
  /// available: the server can send email; recipients: confirmed Owners and Admins.
  email: { available: boolean; enabled: boolean; recipients: number };
  webhook: { connected: boolean; host?: string; kind?: "discord" | "generic" };
}

export interface NotificationPreferences {
  emailAlerts: boolean;
  /// Minutes after midnight in the given IANA time zone; may run past midnight.
  quietHours: { startMinute: number; endMinute: number; timezone: string } | null;
}

export const settingsApi = {
  async getMyNotifications(orgId: string): Promise<NotificationPreferences> {
    const response = await apiClient.get<{ success: true; data: NotificationPreferences }>(`${orgPath(orgId)}/settings/my-notifications`);
    return response.data.data;
  },

  async setMyNotifications(orgId: string, prefs: NotificationPreferences): Promise<NotificationPreferences> {
    const response = await apiClient.put<{ success: true; data: NotificationPreferences }>(`${orgPath(orgId)}/settings/my-notifications`, prefs);
    return response.data.data;
  },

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
