import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Alert rules and alerts on a real database: the API (who may do what, which
// organization sees what) and the evaluator (fires once, resolves, honours
// "for how long" and "offline for").

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let evaluateAlerts: typeof import("../../modules/alert/alertEvaluator").evaluateAlerts;

type Person = { id: string; email: string };
let owner: Person;
let viewer: Person;
let bravoOwner: Person;
let acme: string;
let bravo: string;
let laptop: string;
let spare: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ evaluateAlerts } = await import("../../modules/alert/alertEvaluator"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  const person = (email: string) =>
    prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash: "not-used" }, select: { id: true, email: true } });
  owner = await person("olivia@acme.example");
  viewer = await person("vera@acme.example");
  bravoOwner = await person("bob@bravo.example");
  acme = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  bravo = (await prisma.organization.create({ data: { name: "Bravo", slug: "bravo" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, orgId: acme, role: "OWNER" },
      { userId: viewer.id, orgId: acme, role: "VIEWER" },
      { userId: bravoOwner.id, orgId: bravo, role: "OWNER" },
    ],
  });
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1", isOnline: true, lastSeenAt: new Date() } })).id;
  spare = (await prisma.device.create({ data: { orgId: acme, name: "Spare", tokenHash: "t2", isOnline: true, lastSeenAt: new Date() } })).id;
});

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

function as(user: Person) {
  const auth = { Authorization: `Bearer ${accessTokenFor(user)}` };
  return {
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set(auth).send(body),
    delete: (url: string) => request(app).delete(url).set(auth),
  };
}

const alertsUrl = (org = acme) => `/api/orgs/${org}/alerts`;

async function addSamples(deviceId: string, disk: number, count: number, cpu = 10) {
  await prisma.metricSample.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      orgId: acme,
      deviceId,
      cpuPercent: cpu,
      memoryPercent: 20,
      diskPercent: disk,
      batteryPercent: null,
      sampledAt: minutesAgo(i),
    })),
  });
}

async function diskRule(extra: Partial<{ deviceId: string | null; threshold: number; forMinutes: number }> = {}) {
  return prisma.alertRule.create({ data: { orgId: acme, kind: "DISK_OVER", threshold: 90, forMinutes: 5, ...extra } });
}

type Body<T> = { data: T };

describe("rules API", () => {
  it("lets an admin-level member create, change and delete rules, and a viewer only look", async () => {
    const created = await as(owner).post(`${alertsUrl()}/rules`, { kind: "DISK_OVER", threshold: 90 });
    expect(created.status).toBe(201);
    const rule = (created.body as Body<{ id: string; forMinutes: number; deviceId: string | null }>).data;
    expect(rule).toMatchObject({ forMinutes: 5, deviceId: null });

    expect((await as(viewer).get(`${alertsUrl()}/rules`)).status).toBe(200);
    expect((await as(viewer).post(`${alertsUrl()}/rules`, { kind: "DISK_OVER", threshold: 80 })).status).toBe(403);
    expect((await as(viewer).delete(`${alertsUrl()}/rules/${rule.id}`)).status).toBe(403);

    const changed = await as(owner).patch(`${alertsUrl()}/rules/${rule.id}`, { threshold: 95, enabled: false });
    expect(changed.status).toBe(200);
    expect((changed.body as Body<object>).data).toMatchObject({ threshold: 95, enabled: false });

    expect((await as(owner).delete(`${alertsUrl()}/rules/${rule.id}`)).status).toBe(200);
    expect(await prisma.alertRule.count()).toBe(0);
  });

  it("refuses nonsense thresholds, and a laptop from another organization", async () => {
    expect((await as(owner).post(`${alertsUrl()}/rules`, { kind: "DISK_OVER", threshold: 150 })).status).toBe(400);
    expect((await as(owner).post(`${alertsUrl()}/rules`, { kind: "OFFLINE_FOR", threshold: 2.5 })).status).toBe(400);
    expect((await as(owner).post(`${alertsUrl()}/rules`, { kind: "DISK_OVER", threshold: 0 })).status).toBe(400);

    const foreign = await prisma.device.create({ data: { orgId: bravo, name: "Theirs", tokenHash: "t3" } });
    expect((await as(owner).post(`${alertsUrl()}/rules`, { kind: "DISK_OVER", threshold: 90, deviceId: foreign.id })).status).toBe(404);
  });

  it("keeps rules private to their organization", async () => {
    const rule = await diskRule();
    expect((await as(bravoOwner).get(`${alertsUrl(bravo)}/rules`)).body).toMatchObject({ data: [] });
    expect((await as(bravoOwner).patch(`${alertsUrl(bravo)}/rules/${rule.id}`, { enabled: false })).status).toBe(404);
    expect((await as(bravoOwner).delete(`${alertsUrl(bravo)}/rules/${rule.id}`)).status).toBe(404);
    expect(await prisma.alertRule.count()).toBe(1);
  });
});

describe("evaluating rules", () => {
  it("fires once when a laptop stays over the limit, and not again while it stays there", async () => {
    await diskRule();
    await addSamples(laptop, 95, 5);

    expect(await evaluateAlerts()).toEqual({ fired: 1, resolved: 0 });
    expect(await evaluateAlerts()).toEqual({ fired: 0, resolved: 0 });

    const alerts = await prisma.alert.findMany();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ deviceId: laptop, state: "FIRING", value: 95 });
  });

  it("needs the whole period over the limit, not one spike", async () => {
    await diskRule();
    await addSamples(laptop, 95, 4);
    await prisma.metricSample.create({ data: { orgId: acme, deviceId: laptop, cpuPercent: 1, memoryPercent: 1, diskPercent: 40, sampledAt: minutesAgo(2.5) } });

    expect((await evaluateAlerts()).fired).toBe(0);
  });

  it("applies an all-laptops rule to every laptop, and a one-laptop rule to just that one", async () => {
    await diskRule();
    await diskRule({ deviceId: laptop, threshold: 80 });
    await addSamples(laptop, 95, 5);
    await addSamples(spare, 85, 5);

    await evaluateAlerts();

    const alerts = await prisma.alert.findMany({ include: { rule: true } });
    // laptop: breaches both rules; spare: over 80 but the 80 rule is laptop-only, and under 90.
    expect(alerts.map((a) => a.deviceId).sort()).toEqual([laptop, laptop].sort());
  });

  it("resolves when the laptop is back under the limit", async () => {
    await diskRule();
    await addSamples(laptop, 95, 5);
    await evaluateAlerts();

    await prisma.metricSample.deleteMany();
    await addSamples(laptop, 50, 5);

    expect(await evaluateAlerts()).toEqual({ fired: 0, resolved: 1 });
    const alert = await prisma.alert.findFirstOrThrow();
    expect(alert.state).toBe("RESOLVED");
    expect(alert.resolvedAt).not.toBeNull();
  });

  it("fires again for a new occurrence after a resolve", async () => {
    await diskRule();
    await addSamples(laptop, 95, 5);
    await evaluateAlerts();
    await prisma.metricSample.deleteMany();
    await evaluateAlerts();
    await addSamples(laptop, 96, 5);
    await evaluateAlerts();

    expect(await prisma.alert.count()).toBe(2);
    expect(await prisma.alert.count({ where: { state: { not: "RESOLVED" } } })).toBe(1);
  });

  it("resolves quietly when its rule is switched off", async () => {
    const rule = await diskRule();
    await addSamples(laptop, 95, 5);
    await evaluateAlerts();

    await prisma.alertRule.update({ where: { id: rule.id }, data: { enabled: false } });
    expect(await evaluateAlerts()).toEqual({ fired: 0, resolved: 1 });
  });

  it("fires an offline rule once a laptop has been offline long enough", async () => {
    await prisma.alertRule.create({ data: { orgId: acme, kind: "OFFLINE_FOR", threshold: 10, forMinutes: 0 } });
    await prisma.device.update({ where: { id: laptop }, data: { isOnline: false, lastSeenAt: minutesAgo(5) } });
    expect((await evaluateAlerts()).fired).toBe(0);

    await prisma.device.update({ where: { id: laptop }, data: { lastSeenAt: minutesAgo(30) } });
    expect((await evaluateAlerts()).fired).toBe(1);
    expect((await prisma.alert.findFirstOrThrow()).value).toBeGreaterThanOrEqual(30);

    await prisma.device.update({ where: { id: laptop }, data: { isOnline: true, lastSeenAt: new Date() } });
    expect((await evaluateAlerts()).resolved).toBe(1);
  });

  it("fires a battery rule on low readings", async () => {
    await prisma.alertRule.create({ data: { orgId: acme, kind: "BATTERY_UNDER", threshold: 20, forMinutes: 2 } });
    await prisma.metricSample.createMany({
      data: [0, 1, 2].map((i) => ({ orgId: acme, deviceId: laptop, cpuPercent: 1, memoryPercent: 1, diskPercent: 1, batteryPercent: 12, sampledAt: minutesAgo(i) })),
    });
    expect((await evaluateAlerts()).fired).toBe(1);
  });
});

describe("alerts API", () => {
  async function firing() {
    await diskRule();
    await addSamples(laptop, 95, 5);
    await evaluateAlerts();
    return prisma.alert.findFirstOrThrow();
  }

  it("lists open alerts with the laptop and rule, for any member of the organization", async () => {
    await firing();
    const res = await as(viewer).get(alertsUrl());
    expect(res.status).toBe(200);
    const [alert] = (res.body as Body<{ state: string; device: { name: string }; rule: { kind: string } }[]>).data;
    expect(alert).toMatchObject({ state: "FIRING", device: { name: "Laptop" }, rule: { kind: "DISK_OVER" } });

    expect((await as(bravoOwner).get(alertsUrl(bravo))).body).toMatchObject({ data: [] });
    expect((await as(bravoOwner).get(alertsUrl())).status).toBe(404);
  });

  it("lets an admin acknowledge, not a viewer, and not another organization", async () => {
    const alert = await firing();

    expect((await as(viewer).post(`${alertsUrl()}/${alert.id}/acknowledge`)).status).toBe(403);
    expect((await as(bravoOwner).post(`${alertsUrl(bravo)}/${alert.id}/acknowledge`)).status).toBe(404);

    const res = await as(owner).post(`${alertsUrl()}/${alert.id}/acknowledge`);
    expect(res.status).toBe(200);
    const stored = await prisma.alert.findUniqueOrThrow({ where: { id: alert.id } });
    expect(stored).toMatchObject({ state: "ACKNOWLEDGED", acknowledgedById: owner.id });
    expect(stored.acknowledgedAt).not.toBeNull();

    // Acknowledging again is fine, and an acknowledged alert still resolves.
    expect((await as(owner).post(`${alertsUrl()}/${alert.id}/acknowledge`)).status).toBe(200);
    await prisma.metricSample.deleteMany();
    await evaluateAlerts();
    expect((await as(owner).post(`${alertsUrl()}/${alert.id}/acknowledge`)).status).toBe(409);
  });

  it("filters resolved alerts", async () => {
    await firing();
    await prisma.metricSample.deleteMany();
    await evaluateAlerts();

    expect(((await as(owner).get(`${alertsUrl()}?state=open`)).body as Body<unknown[]>).data).toHaveLength(0);
    expect(((await as(owner).get(`${alertsUrl()}?state=resolved`)).body as Body<unknown[]>).data).toHaveLength(1);
  });

  it("goes with the laptop when it is removed", async () => {
    await firing();
    await prisma.device.delete({ where: { id: laptop } });
    expect(await prisma.alert.count()).toBe(0);
  });
});
