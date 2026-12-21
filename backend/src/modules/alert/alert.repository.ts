import { AlertKind, AlertState, Prisma } from "@prisma/client";
import { prisma } from "../../prisma/client";
import { KIND_INFO } from "./alert.types";

const alertInclude = {
  device: { select: { id: true, name: true } },
  rule: { select: { id: true, kind: true, threshold: true, forMinutes: true } },
} as const;

export interface RuleInput {
  deviceId: string | null;
  kind: AlertKind;
  threshold: number;
  forMinutes: number;
}

export interface Breach {
  deviceId: string;
  value: number;
}

export const alertRepository = {
  // ----- rules -----
  listRules(orgId: string) {
    return prisma.alertRule.findMany({
      where: { orgId },
      orderBy: { createdAt: "asc" },
      include: { device: { select: { id: true, name: true } } },
    });
  },

  countRules(orgId: string): Promise<number> {
    return prisma.alertRule.count({ where: { orgId } });
  },

  createRule(orgId: string, input: RuleInput) {
    return prisma.alertRule.create({
      data: { orgId, ...input },
      include: { device: { select: { id: true, name: true } } },
    });
  },

  async updateRule(orgId: string, ruleId: string, data: Partial<Omit<RuleInput, "kind" | "deviceId">> & { enabled?: boolean }) {
    const { count } = await prisma.alertRule.updateMany({ where: { id: ruleId, orgId }, data });
    if (count === 0) return null;
    return prisma.alertRule.findFirst({ where: { id: ruleId, orgId }, include: { device: { select: { id: true, name: true } } } });
  },

  async deleteRule(orgId: string, ruleId: string): Promise<boolean> {
    const { count } = await prisma.alertRule.deleteMany({ where: { id: ruleId, orgId } });
    return count === 1;
  },

  allEnabledRules() {
    return prisma.alertRule.findMany({ where: { enabled: true } });
  },

  // ----- alerts -----
  list(orgId: string, filter: "open" | "resolved" | "all", limit: number) {
    const state: Prisma.AlertWhereInput =
      filter === "open" ? { state: { not: "RESOLVED" } } : filter === "resolved" ? { state: "RESOLVED" } : {};
    return prisma.alert.findMany({
      where: { orgId, ...state },
      orderBy: { firedAt: "desc" },
      take: limit,
      include: alertInclude,
    });
  },

  openAlerts() {
    return prisma.alert.findMany({ where: { state: { not: "RESOLVED" } } });
  },

  create(params: { orgId: string; ruleId: string; deviceId: string; value: number; firedAt: Date }) {
    return prisma.alert.create({ data: params, include: alertInclude });
  },

  async resolve(alertIds: string[], at: Date): Promise<void> {
    if (alertIds.length === 0) return;
    await prisma.alert.updateMany({
      where: { id: { in: alertIds }, state: { not: "RESOLVED" } },
      data: { state: "RESOLVED", resolvedAt: at },
    });
  },

  /// Only a firing alert can be acknowledged; false means it was not (or
  /// belongs to another organization).
  async acknowledge(orgId: string, alertId: string, userId: string, at: Date): Promise<boolean> {
    const { count } = await prisma.alert.updateMany({
      where: { id: alertId, orgId, state: "FIRING" },
      data: { state: "ACKNOWLEDGED" satisfies AlertState, acknowledgedAt: at, acknowledgedById: userId },
    });
    return count === 1;
  },

  findInOrg(orgId: string, alertId: string) {
    return prisma.alert.findFirst({ where: { id: alertId, orgId }, include: alertInclude });
  },

  // ----- evaluation -----
  /// Laptops whose readings over the last `windowMinutes` all breached the
  /// threshold (at least half the expected readings present, so one stray
  /// reading cannot fire a "for 10 minutes" rule). Scoped to the rule's
  /// organization, and to its laptop when it has one.
  async metricBreaches(rule: { orgId: string; deviceId: string | null; kind: AlertKind; threshold: number; forMinutes: number }, now: Date): Promise<Breach[]> {
    const info = KIND_INFO[rule.kind];
    if (!info.column) return [];

    const since = new Date(now.getTime() - rule.forMinutes * 60_000);
    const minReadings = Math.max(1, Math.floor(rule.forMinutes / 2));
    // The column name comes from the fixed table above, never from input.
    const column = Prisma.raw(`"${info.column}"`);
    const device = rule.deviceId ? Prisma.sql`AND "deviceId" = ${rule.deviceId}` : Prisma.empty;
    const worst = info.direction === "over" ? Prisma.raw("min") : Prisma.raw("max");
    const breaches = info.direction === "over" ? Prisma.sql`HAVING min(${column}) > ${rule.threshold}` : Prisma.sql`HAVING max(${column}) < ${rule.threshold}`;

    const rows = await prisma.$queryRaw<{ deviceId: string; value: number }[]>`
      SELECT "deviceId", ${worst}(${column})::float8 AS value
      FROM "metric_samples"
      WHERE "orgId" = ${rule.orgId} AND "sampledAt" >= ${since} ${device}
      GROUP BY "deviceId"
      ${breaches} AND count(${column}) >= ${minReadings}`;
    return rows;
  },

  /// Laptops that have been offline at least `minutes`.
  async offlineBreaches(rule: { orgId: string; deviceId: string | null; threshold: number }, now: Date): Promise<Breach[]> {
    const cutoff = new Date(now.getTime() - rule.threshold * 60_000);
    const devices = await prisma.device.findMany({
      where: {
        orgId: rule.orgId,
        isOnline: false,
        lastSeenAt: { not: null, lte: cutoff },
        ...(rule.deviceId ? { id: rule.deviceId } : {}),
      },
      select: { id: true, lastSeenAt: true },
    });
    return devices.map((d) => ({
      deviceId: d.id,
      value: Math.floor((now.getTime() - (d.lastSeenAt as Date).getTime()) / 60_000),
    }));
  },
};
