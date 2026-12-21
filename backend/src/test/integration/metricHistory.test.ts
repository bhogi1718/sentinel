import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";
import type { SystemMetrics } from "../../modules/metrics/metrics.types";

// Metric history on a real database: what the sampler stores, what the
// history route returns (averaged, newest range only, own organization only)
// and what retention removes.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let sampleOnce: typeof import("../../modules/metrics/metricsSampler").sampleOnce;
let pruneMetricSamples: typeof import("../../modules/audit/auditRetention").pruneMetricSamples;

type Person = { id: string; email: string };
let owner: Person;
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
  ({ sampleOnce } = await import("../../modules/metrics/metricsSampler"));
  ({ pruneMetricSamples } = await import("../../modules/audit/auditRetention"));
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
  bravoOwner = await person("bob@bravo.example");
  acme = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  bravo = (await prisma.organization.create({ data: { name: "Bravo", slug: "bravo" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, orgId: acme, role: "OWNER" },
      { userId: bravoOwner.id, orgId: bravo, role: "OWNER" },
    ],
  });
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1", isOnline: true } })).id;
  spare = (await prisma.device.create({ data: { orgId: acme, name: "Spare", tokenHash: "t2", isOnline: true } })).id;
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

const reading = (cpu: number): SystemMetrics => ({
  cpuPercent: cpu,
  memoryUsedBytes: 4,
  memoryTotalBytes: 8,
  diskUsedBytes: 90,
  diskTotalBytes: 100,
  batteryPercent: 50,
  networkDownloadBytesPerSec: 0,
  networkUploadBytesPerSec: 0,
  networkTotalReceivedBytes: 0,
  networkTotalTransmittedBytes: 0,
  pingMs: null,
});

function sample(deviceId: string, cpu: number, sampledAt: Date, orgId = acme) {
  return prisma.metricSample.create({
    data: { orgId, deviceId, cpuPercent: cpu, memoryPercent: 50, diskPercent: 90, batteryPercent: 50, sampledAt },
  });
}

function history(range: string, user = owner, org = acme, device = laptop) {
  return request(app)
    .get(`/api/orgs/${org}/devices/${device}/metrics/history?range=${range}`)
    .set("Authorization", `Bearer ${accessTokenFor(user)}`);
}

type Points = { at: string; cpuPercent: number; memoryPercent: number; diskPercent: number; batteryPercent: number | null }[];
const points = (res: request.Response) => (res.body as { data: Points }).data;

describe("sampling", () => {
  it("stores one reading per online device that answers, as percentages", async () => {
    const stored = await sampleOnce((device) => (device.id === spare ? Promise.reject(new Error("no answer")) : Promise.resolve(reading(42))));

    expect(stored).toBe(1);
    const rows = await prisma.metricSample.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deviceId: laptop, orgId: acme, cpuPercent: 42, memoryPercent: 50, diskPercent: 90, batteryPercent: 50 });
  });

  it("skips devices that are offline", async () => {
    await prisma.device.updateMany({ data: { isOnline: false } });
    expect(await sampleOnce(() => Promise.resolve(reading(10)))).toBe(0);
  });
});

describe("history route", () => {
  it("averages readings into buckets, oldest first", async () => {
    // Two readings inside one 60-second bucket, 30 minutes back.
    const bucketStart = Math.floor((Date.now() - 30 * 60_000) / 60_000) * 60_000;
    await sample(laptop, 10, new Date(bucketStart + 5_000));
    await sample(laptop, 30, new Date(bucketStart + 25_000));
    await sample(laptop, 80, minutesAgo(5));

    const res = await history("1h");

    expect(res.status).toBe(200);
    const result = points(res);
    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].cpuPercent).toBeCloseTo(20, 5);
    expect(result[result.length - 1].cpuPercent).toBeCloseTo(80, 5);
    expect(new Date(result[0].at).getTime()).toBeLessThan(new Date(result[result.length - 1].at).getTime());
    expect(result[0]).toMatchObject({ memoryPercent: 50, diskPercent: 90, batteryPercent: 50 });
  });

  it("returns only the range asked for and only this device", async () => {
    await sample(laptop, 10, minutesAgo(30));
    await sample(laptop, 70, minutesAgo(120));
    await sample(spare, 99, minutesAgo(10));

    expect(points(await history("1h"))).toHaveLength(1);
    expect(points(await history("6h"))).toHaveLength(2);
  });

  it("is empty, not an error, for a laptop with no readings yet", async () => {
    const res = await history("24h");
    expect(res.status).toBe(200);
    expect(points(res)).toEqual([]);
  });

  it("refuses another organization and an unknown range", async () => {
    await sample(laptop, 10, minutesAgo(5));

    expect((await history("1h", bravoOwner, bravo, laptop)).status).toBe(404);
    expect((await history("1h", bravoOwner, acme, laptop)).status).toBe(404);
    expect((await history("1y")).status).toBe(400);
  });
});

describe("retention", () => {
  it("removes readings older than a week and keeps the rest", async () => {
    await sample(laptop, 10, new Date(Date.now() - 8 * 86_400_000));
    await sample(laptop, 20, new Date(Date.now() - 6 * 86_400_000));

    expect(await pruneMetricSamples()).toBe(1);
    expect(await prisma.metricSample.count()).toBe(1);
  });

  it("goes with the device when it is removed", async () => {
    await sample(laptop, 10, minutesAgo(5));
    await prisma.device.delete({ where: { id: laptop } });
    expect(await prisma.metricSample.count()).toBe(0);
  });
});
