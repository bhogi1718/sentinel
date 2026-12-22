import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Location while missing, on a real database with a fake agent socket: asked
// for by the person marking it missing, stored only while it is missing,
// capped, hidden from Viewers, and gone when the laptop is found.

const emitted: { deviceId: string; event: string; payload: unknown }[] = [];
const connected = new Set<string>();

vi.mock("../../modules/device/agentConnection", () => ({
  connectedAgentFor: () => Promise.reject(new Error("not used here")),
  agentSocketIfConnected: (deviceId: string) =>
    Promise.resolve(connected.has(deviceId) ? { emit: (event: string, payload: unknown) => emitted.push({ deviceId, event, payload }) } : null),
}));
vi.mock("../../modules/notification/notifier", () => ({ notifyOrg: () => undefined, toPlainText: (s: string) => s }));

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let locationService: typeof import("../../modules/location/location.service").locationService;
let admin: { id: string; email: string };
let viewer: { id: string; email: string };
let acme: string;
let laptop: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ locationService } = await import("../../modules/location/location.service"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  emitted.length = 0;
  connected.clear();
  const person = (email: string) =>
    prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash: "not-used" }, select: { id: true, email: true } });
  admin = await person("ada@acme.example");
  viewer = await person("vera@acme.example");
  acme = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: admin.id, orgId: acme, role: "ADMIN" },
      { userId: viewer.id, orgId: acme, role: "VIEWER" },
    ],
  });
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1" } })).id;
});

const as = (user: { id: string; email: string }) => ({ Authorization: `Bearer ${accessTokenFor(user)}` });
const base = () => `/api/orgs/${acme}/devices/${laptop}`;
const mark = (body: object) => request(app).put(`${base()}/lost-mode`).set(as(admin)).send(body);
const view = (user = admin) => request(app).get(`${base()}/location`).set(as(user));
const fix = (n = 0) => ({ latitude: 10 + n / 1000, longitude: 20, accuracyMeters: 120.4, source: "Wi-Fi" });
type Points = { requested: boolean; points: { latitude: number | null; accuracyMeters: number | null; error: string | null }[] };
const pointsOf = (res: { body: unknown }) => (res.body as { data: Points }).data;

describe("asking for location", () => {
  it("tells the agent only when it was asked for", async () => {
    connected.add(laptop);
    await mark({ contact: "ada@acme.example" });
    await mark({ contact: "ada@acme.example", trackLocation: true });
    expect(emitted.map((e) => (e.payload as { trackLocation: boolean }).trackLocation)).toEqual([false, true]);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: laptop } })).lostTrackLocation).toBe(true);
  });

  it("re-sends the request when the laptop reconnects", async () => {
    await mark({ contact: "ada@acme.example", trackLocation: true });
    connected.add(laptop);
    const { lostModeService } = await import("../../modules/lostmode/lostmode.service");
    await lostModeService.onAgentConnected(laptop);
    expect(emitted.at(-1)?.payload).toMatchObject({ active: true, trackLocation: true });
  });
});

describe("storing reports", () => {
  it("keeps a report only while the laptop is missing with location requested", async () => {
    expect(await locationService.record(laptop, fix())).toBe(false);
    await mark({ contact: "c" });
    expect(await locationService.record(laptop, fix())).toBe(false);
    await mark({ contact: "c", trackLocation: true });
    expect(await locationService.record(laptop, fix())).toBe(true);
    expect(await prisma.deviceLocation.count()).toBe(1);
  });

  it("keeps a failure as a note, so the console can say why there is no position", async () => {
    await mark({ contact: "c", trackLocation: true });
    await locationService.record(laptop, { error: "Location access is turned off for this user in Windows settings" });
    const { points } = pointsOf(await view());
    expect(points[0]).toMatchObject({ latitude: null });
    expect(points[0].error).toContain("turned off");
  });

  it("keeps only the latest 50", async () => {
    await mark({ contact: "c", trackLocation: true });
    for (let n = 0; n < 53; n++) {
      await locationService.record(laptop, fix(n));
      // Distinct timestamps, as real reports minutes apart would have.
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(await prisma.deviceLocation.count()).toBe(50);
    const newest = await prisma.deviceLocation.findFirstOrThrow({ orderBy: { capturedAt: "desc" } });
    expect(newest.latitude).toBeCloseTo(10.052);
  });

  it("rejects impossible positions", async () => {
    const { locationReportSchema } = await import("../../modules/location/location.service");
    expect(locationReportSchema.safeParse({ latitude: 91, longitude: 0 }).success).toBe(false);
    expect(locationReportSchema.safeParse({ latitude: 0, longitude: 181 }).success).toBe(false);
    expect(locationReportSchema.safeParse({ latitude: "x", longitude: 0 }).success).toBe(false);
    expect(locationReportSchema.safeParse({ latitude: 10, longitude: 20 }).success).toBe(true);
  });
});

describe("seeing it", () => {
  it("shows the newest first, rounded, to an admin only", async () => {
    await mark({ contact: "c", trackLocation: true });
    await locationService.record(laptop, fix(1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await locationService.record(laptop, fix(2));
    const data = pointsOf(await view());
    expect(data.requested).toBe(true);
    expect(data.points).toHaveLength(2);
    expect(data.points[0].latitude).toBeCloseTo(10.002);
    expect(data.points[0].accuracyMeters).toBe(120);
    expect((await view(viewer)).status).toBe(403);
  });

  it("shows nothing for a laptop that is not missing", async () => {
    await prisma.deviceLocation.create({ data: { deviceId: laptop, latitude: 1, longitude: 2 } });
    expect(pointsOf(await view())).toEqual({ requested: false, points: [] });
  });
});

describe("marking it found", () => {
  it("deletes every point and stops asking", async () => {
    connected.add(laptop);
    await mark({ contact: "c", trackLocation: true });
    await locationService.record(laptop, fix());
    await request(app).delete(`${base()}/lost-mode`).set(as(admin));
    expect(await prisma.deviceLocation.count()).toBe(0);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: laptop } })).lostTrackLocation).toBe(false);
    expect(emitted.at(-1)?.payload).toMatchObject({ active: false, trackLocation: false });
    expect(await locationService.record(laptop, fix())).toBe(false);
  });

  it("deletes the trail if location is switched off while still missing", async () => {
    await mark({ contact: "c", trackLocation: true });
    await locationService.record(laptop, fix());
    await mark({ contact: "c", trackLocation: false });
    expect(await prisma.deviceLocation.count()).toBe(0);
  });
});
