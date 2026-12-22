import crypto, { randomUUID } from "crypto";
import { Prisma, ScriptRunStatus } from "@prisma/client";
import { z } from "zod";
import { ApiError } from "../../common/ApiError";
import { logger } from "../../config/logger";
import { prisma } from "../../prisma/client";
import { DeviceBoundRequest, settlePending } from "../../realtime/pendingRequests";
import { auditService } from "../audit/audit.service";
import { AuditActor } from "../audit/audit.types";
import { connectedAgentFor } from "../device/agentConnection";
import { deviceRepository } from "../device/device.repository";
import { RunScriptInput, SaveScriptInput, scriptResponseSchema } from "./script.validation";

/// The agent gets the script's time limit plus a margin to start and report.
const DEFAULT_TIMEOUT_S = 120;
const MARGIN_MS = 30_000;
/// A run still "running" this long after it started lost its connection or
/// the server restarted; it is shown as failed rather than running forever.
const STALE_AFTER_MS = 15 * 60_000;

interface PendingRun extends DeviceBoundRequest {
  runId: string;
}
const pendingRuns = new Map<string, PendingRun>();

const STATUS: Record<z.infer<typeof scriptResponseSchema>["status"], ScriptRunStatus> = {
  success: "SUCCESS",
  failed: "FAILED",
  timeout: "TIMEOUT",
  refused: "REFUSED",
};

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/// Running code on laptops is the most powerful thing this server can do, so
/// the person doing it must have a second factor set up: a stolen password
/// alone is not enough to reach it.
async function requireTwoFactor(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } });
  if (!user?.totpEnabledAt) {
    throw ApiError.forbidden("Turn on two-factor sign-in (Settings, Account) before saving or running scripts");
  }
}

export const scriptService = {
  list(orgId: string) {
    return prisma.script.findMany({ where: { orgId }, orderBy: { name: "asc" } });
  },

  async save(orgId: string, actor: AuditActor, input: SaveScriptInput, scriptId?: string) {
    await requireTwoFactor(actor.id);
    try {
      const script = scriptId
        ? await prisma.script.update({ where: { id: scriptId, orgId }, data: input })
        : await prisma.script.create({ data: { ...input, orgId, createdById: actor.id } });
      await auditService.record({
        orgId,
        actor,
        action: "SCRIPT_SAVED",
        outcome: "SUCCESS",
        detail: { script: script.name, sha256: sha256(script.body), created: !scriptId },
      });
      return script;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        if (err.code === "P2002") throw ApiError.conflict("A script with that name already exists");
        if (err.code === "P2025") throw ApiError.notFound("Script not found");
      }
      throw err;
    }
  },

  async remove(orgId: string, actor: AuditActor, scriptId: string): Promise<void> {
    await requireTwoFactor(actor.id);
    const script = await prisma.script.findFirst({ where: { id: scriptId, orgId } });
    if (!script) throw ApiError.notFound("Script not found");
    await prisma.script.delete({ where: { id: script.id } });
    await auditService.record({ orgId, actor, action: "SCRIPT_DELETED", outcome: "SUCCESS", detail: { script: script.name } });
  },

  /// Starts a run and returns at once with its id; the agent's answer fills
  /// the record in (the dashboard polls it). A script can run for minutes,
  /// longer than a web request should be held open.
  async start(orgId: string, actor: AuditActor, scriptId: string, input: RunScriptInput) {
    await requireTwoFactor(actor.id);
    const script = await prisma.script.findFirst({ where: { id: scriptId, orgId } });
    if (!script) throw ApiError.notFound("Script not found");
    const device = await deviceRepository.findInOrg(orgId, input.deviceId);
    if (!device) throw ApiError.notFound("Device not found");
    return this.dispatch(orgId, actor, script, device, input.timeoutSeconds);
  },

  /// Sends the script to the laptop and records the run. Callers have
  /// already checked who may do this; `scheduleId` marks a run a schedule
  /// started.
  async dispatch(
    orgId: string,
    actor: AuditActor,
    script: { id: string; name: string; body: string },
    device: NonNullable<Awaited<ReturnType<typeof deviceRepository.findInOrg>>>,
    timeoutSecondsRequested?: number,
    scheduleId?: string,
  ) {
    const subject = { id: device.id, orgId, name: device.name };
    const detail = { script: script.name, sha256: sha256(script.body) };
    let agentSocket;
    try {
      agentSocket = await connectedAgentFor(device, "run a script");
    } catch (err) {
      await auditService.record({ actor, device: subject, action: "SCRIPT_RUN", outcome: "FAILURE", detail: { ...detail, error: "offline" } });
      throw err;
    }

    const run = await prisma.scriptRun.create({
      data: {
        orgId,
        scriptId: script.id,
        scriptName: script.name,
        body: script.body,
        deviceId: device.id,
        deviceName: device.name,
        startedById: actor.id,
        startedByEmail: actor.email,
        scheduleId,
      },
    });
    await auditService.record({ actor, device: subject, action: "SCRIPT_RUN", outcome: "SUCCESS", detail: { ...detail, runId: run.id, ...(scheduleId ? { scheduleId } : {}) } });

    const timeoutSeconds = timeoutSecondsRequested ?? DEFAULT_TIMEOUT_S;
    const requestId = randomUUID();
    const timeout = setTimeout(() => {
      pendingRuns.delete(requestId);
      void finish(run.id, { status: "FAILED", output: "No response from the agent" });
    }, timeoutSeconds * 1000 + MARGIN_MS);
    pendingRuns.set(requestId, { deviceId: device.id, runId: run.id, timeout });
    agentSocket.emit("script:request", { requestId, body: script.body, timeoutSeconds });
    return run;
  },

  resolve(fromDeviceId: string, payload: z.infer<typeof scriptResponseSchema>): void {
    const pending = settlePending(pendingRuns, payload.requestId, fromDeviceId);
    if (!pending) return;
    void finish(pending.runId, {
      status: STATUS[payload.status],
      exitCode: payload.exitCode ?? null,
      output: payload.output,
      durationMs: payload.durationMs,
    });
  },

  async listRuns(orgId: string, limit = 30) {
    await prisma.scriptRun.updateMany({
      where: { orgId, status: "RUNNING", startedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
      data: { status: "FAILED", output: "The run never reported back", finishedAt: new Date() },
    });
    return prisma.scriptRun.findMany({ where: { orgId }, orderBy: { startedAt: "desc" }, take: limit });
  },

  async getRun(orgId: string, runId: string) {
    const run = await prisma.scriptRun.findFirst({ where: { id: runId, orgId } });
    if (!run) throw ApiError.notFound("Run not found");
    return run;
  },
};

async function finish(
  runId: string,
  result: { status: ScriptRunStatus; exitCode?: number | null; output: string; durationMs?: number },
): Promise<void> {
  try {
    await prisma.scriptRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: { status: result.status, exitCode: result.exitCode ?? null, output: result.output, durationMs: result.durationMs ?? null, finishedAt: new Date() },
    });
  } catch (err) {
    logger.error(`Could not record the result of script run ${runId}`, { error: err instanceof Error ? err.message : err });
  }
}
