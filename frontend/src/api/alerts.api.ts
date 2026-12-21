import { apiClient } from "./client";
import { orgPath } from "./paths";

export type AlertKind = "CPU_OVER" | "MEMORY_OVER" | "DISK_OVER" | "BATTERY_UNDER" | "OFFLINE_FOR";
export type AlertState = "FIRING" | "ACKNOWLEDGED" | "RESOLVED";
export type AlertFilter = "open" | "resolved" | "all";

export interface Alert {
  id: string;
  state: AlertState;
  value: number | null;
  firedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  device: { id: string; name: string };
  rule: { id: string; kind: AlertKind; threshold: number; forMinutes: number };
}

export interface AlertRule {
  id: string;
  kind: AlertKind;
  threshold: number;
  forMinutes: number;
  enabled: boolean;
  /// Empty: every laptop in the organization.
  device: { id: string; name: string } | null;
}

export interface NewAlertRule {
  deviceId: string | null;
  kind: AlertKind;
  threshold: number;
  forMinutes: number;
}

type Reply<T> = { success: true; data: T };

export const alertsApi = {
  async list(orgId: string, state: AlertFilter): Promise<Alert[]> {
    const response = await apiClient.get<Reply<Alert[]>>(`${orgPath(orgId)}/alerts`, { params: { state } });
    return response.data.data;
  },

  async acknowledge(orgId: string, alertId: string): Promise<void> {
    await apiClient.post(`${orgPath(orgId)}/alerts/${alertId}/acknowledge`);
  },

  async listRules(orgId: string): Promise<AlertRule[]> {
    const response = await apiClient.get<Reply<AlertRule[]>>(`${orgPath(orgId)}/alerts/rules`);
    return response.data.data;
  },

  async createRule(orgId: string, rule: NewAlertRule): Promise<AlertRule> {
    const response = await apiClient.post<Reply<AlertRule>>(`${orgPath(orgId)}/alerts/rules`, rule);
    return response.data.data;
  },

  async setRuleEnabled(orgId: string, ruleId: string, enabled: boolean): Promise<void> {
    await apiClient.patch(`${orgPath(orgId)}/alerts/rules/${ruleId}`, { enabled });
  },

  async deleteRule(orgId: string, ruleId: string): Promise<void> {
    await apiClient.delete(`${orgPath(orgId)}/alerts/rules/${ruleId}`);
  },
};
