import { apiClient } from "./client";
import { orgPath } from "./paths";

export interface Script {
  id: string;
  name: string;
  description: string;
  body: string;
  updatedAt: string;
}

export type ScriptRunStatus = "RUNNING" | "SUCCESS" | "FAILED" | "TIMEOUT" | "REFUSED";

export interface ScriptRun {
  id: string;
  scriptName: string;
  body: string;
  deviceName: string;
  startedByEmail: string;
  status: ScriptRunStatus;
  exitCode: number | null;
  output: string;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
  scheduleId: string | null;
}

export interface ScriptInput {
  name: string;
  description: string;
  body: string;
}

export interface ScriptSchedule {
  id: string;
  intervalMinutes: number;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastNote: string;
  createdByEmail: string;
  script: { name: string };
  device: { name: string };
}

type Reply<T> = { success: true; data: T };

export const scriptsApi = {
  async list(orgId: string): Promise<Script[]> {
    return (await apiClient.get<Reply<Script[]>>(`${orgPath(orgId)}/scripts`)).data.data;
  },
  async create(orgId: string, input: ScriptInput): Promise<Script> {
    return (await apiClient.post<Reply<Script>>(`${orgPath(orgId)}/scripts`, input)).data.data;
  },
  async update(orgId: string, scriptId: string, input: ScriptInput): Promise<Script> {
    return (await apiClient.put<Reply<Script>>(`${orgPath(orgId)}/scripts/${scriptId}`, input)).data.data;
  },
  async remove(orgId: string, scriptId: string): Promise<void> {
    await apiClient.delete(`${orgPath(orgId)}/scripts/${scriptId}`);
  },
  async run(orgId: string, scriptId: string, deviceId: string): Promise<ScriptRun> {
    return (await apiClient.post<Reply<ScriptRun>>(`${orgPath(orgId)}/scripts/${scriptId}/run`, { deviceId })).data.data;
  },
  async listSchedules(orgId: string): Promise<ScriptSchedule[]> {
    return (await apiClient.get<Reply<ScriptSchedule[]>>(`${orgPath(orgId)}/scripts/schedules`)).data.data;
  },
  async createSchedule(orgId: string, input: { scriptId: string; deviceId: string; intervalMinutes: number }): Promise<void> {
    await apiClient.post(`${orgPath(orgId)}/scripts/schedules`, input);
  },
  async updateSchedule(orgId: string, id: string, input: { enabled?: boolean; intervalMinutes?: number }): Promise<void> {
    await apiClient.patch(`${orgPath(orgId)}/scripts/schedules/${id}`, input);
  },
  async removeSchedule(orgId: string, id: string): Promise<void> {
    await apiClient.delete(`${orgPath(orgId)}/scripts/schedules/${id}`);
  },
  async listRuns(orgId: string): Promise<ScriptRun[]> {
    return (await apiClient.get<Reply<ScriptRun[]>>(`${orgPath(orgId)}/scripts/runs`)).data.data;
  },
};
