import { ApiError } from "../../common/ApiError";
import { logger } from "../../config/logger";
import { prisma } from "../../prisma/client";
import { auditService } from "../audit/audit.service";
import { AuditActor } from "../audit/audit.types";
import { deviceRepository } from "../device/device.repository";
import { scriptService } from "./script.service";
import { SaveScheduleInput, UpdateScheduleInput } from "./schedule.validation";

const TICK_MS = 60_000;
const MINUTE = 60_000;

/// Unattended code execution runs as the person who created the schedule,
/// so it is only allowed while that person is still an Owner of the
/// organization with two-factor sign-in on. Anything else switches the
/// schedule off rather than letting it carry on with stale authority.
async function creatorStillAllowed(orgId: string, userId: string): Promise<boolean> {
  const member = await prisma.membership.findFirst({
    where: { orgId, userId, role: "OWNER", user: { totpEnabledAt: { not: null } } },
    select: { userId: true },
  });
  return member !== null;
}

async function requireTwoFactor(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } });
  if (!user?.totpEnabledAt) throw ApiError.forbidden("Turn on two-factor sign-in (Settings, Account) before scheduling scripts");
}

export const scheduleService = {
  list(orgId: string) {
    return prisma.scriptSchedule.findMany({
      where: { orgId },
      orderBy: { createdAt: "asc" },
      include: { script: { select: { name: true } }, device: { select: { name: true } } },
    });
  },

  async create(orgId: string, actor: AuditActor, input: SaveScheduleInput) {
    await requireTwoFactor(actor.id);
    const script = await prisma.script.findFirst({ where: { id: input.scriptId, orgId } });
    if (!script) throw ApiError.notFound("Script not found");
    const device = await deviceRepository.findInOrg(orgId, input.deviceId);
    if (!device) throw ApiError.notFound("Device not found");

    const schedule = await prisma.scriptSchedule.create({
      data: {
        orgId,
        scriptId: script.id,
        deviceId: device.id,
        createdById: actor.id,
        createdByEmail: actor.email,
        intervalMinutes: input.intervalMinutes,
        nextRunAt: new Date(Date.now() + input.intervalMinutes * MINUTE),
      },
    });
    await auditService.record({
      actor,
      device: { id: device.id, orgId, name: device.name },
      action: "SCHEDULE_SAVED",
      outcome: "SUCCESS",
      detail: { script: script.name, everyMinutes: input.intervalMinutes, created: true },
    });
    return schedule;
  },

  async update(orgId: string, actor: AuditActor, scheduleId: string, input: UpdateScheduleInput) {
    await requireTwoFactor(actor.id);
    const existing = await prisma.scriptSchedule.findFirst({ where: { id: scheduleId, orgId }, include: { script: true, device: true } });
    if (!existing) throw ApiError.notFound("Schedule not found");
    const interval = input.intervalMinutes ?? existing.intervalMinutes;
    // Switching one on (or changing it) makes the actor the accountable person.
    const schedule = await prisma.scriptSchedule.update({
      where: { id: existing.id },
      data: {
        enabled: input.enabled ?? existing.enabled,
        intervalMinutes: interval,
        createdById: actor.id,
        createdByEmail: actor.email,
        nextRunAt: new Date(Date.now() + interval * MINUTE),
        lastNote: input.enabled === false ? "Switched off" : existing.lastNote,
      },
    });
    await auditService.record({
      actor,
      device: { id: existing.device.id, orgId, name: existing.device.name },
      action: "SCHEDULE_SAVED",
      outcome: "SUCCESS",
      detail: { script: existing.script.name, everyMinutes: interval, enabled: schedule.enabled, created: false },
    });
    return schedule;
  },

  async remove(orgId: string, actor: AuditActor, scheduleId: string): Promise<void> {
    await requireTwoFactor(actor.id);
    const existing = await prisma.scriptSchedule.findFirst({ where: { id: scheduleId, orgId }, include: { script: true, device: true } });
    if (!existing) throw ApiError.notFound("Schedule not found");
    await prisma.scriptSchedule.delete({ where: { id: existing.id } });
    await auditService.record({
      actor,
      device: { id: existing.device.id, orgId, name: existing.device.name },
      action: "SCHEDULE_DELETED",
      outcome: "SUCCESS",
      detail: { script: existing.script.name, everyMinutes: existing.intervalMinutes },
    });
  },

  /// Starts every schedule that is due. Exported for tests; the server calls
  /// it once a minute.
  async runDue(now = new Date()): Promise<void> {
    const due = await prisma.scriptSchedule.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, include: { script: true } });
    for (const schedule of due) {
      const next = new Date(now.getTime() + schedule.intervalMinutes * MINUTE);
      // Claim it first: if another tick already moved nextRunAt, this one skips it.
      const claimed = await prisma.scriptSchedule.updateMany({
        where: { id: schedule.id, nextRunAt: schedule.nextRunAt },
        data: { nextRunAt: next },
      });
      if (claimed.count === 0) continue;
      await runOne(schedule, now).catch((err: unknown) => {
        logger.error(`Schedule ${schedule.id} failed`, { error: err instanceof Error ? err.message : err });
      });
    }
  },
};

async function note(id: string, lastNote: string, extra: { enabled?: boolean; lastRunAt?: Date } = {}): Promise<void> {
  await prisma.scriptSchedule.update({ where: { id }, data: { lastNote, ...extra } });
}

async function runOne(
  schedule: { id: string; orgId: string; deviceId: string; createdById: string; createdByEmail: string; script: { id: string; name: string; body: string } },
  now: Date,
): Promise<void> {
  if (!(await creatorStillAllowed(schedule.orgId, schedule.createdById))) {
    await note(schedule.id, `Switched off: ${schedule.createdByEmail} is no longer an Owner with two-factor on`, { enabled: false });
    return;
  }
  const stillRunning = await prisma.scriptRun.count({ where: { scheduleId: schedule.id, status: "RUNNING" } });
  if (stillRunning > 0) {
    await note(schedule.id, "Skipped: the previous run is still going");
    return;
  }
  const device = await deviceRepository.findInOrg(schedule.orgId, schedule.deviceId);
  if (!device) {
    await note(schedule.id, "Switched off: the laptop was removed", { enabled: false });
    return;
  }
  try {
    await scriptService.dispatch(schedule.orgId, { id: schedule.createdById, email: schedule.createdByEmail }, schedule.script, device, undefined, schedule.id);
    await note(schedule.id, "Started", { lastRunAt: now });
  } catch (err) {
    await note(schedule.id, `Skipped: ${err instanceof ApiError ? err.message : "could not start"}`);
  }
}

/// Checks for due schedules every minute for as long as the server runs.
export function startScriptScheduler(): void {
  const timer = setInterval(() => {
    scheduleService.runDue().catch((err: unknown) => {
      logger.error("Script scheduler tick failed", { error: err instanceof Error ? err.message : err });
    });
  }, TICK_MS);
  timer.unref();
}
