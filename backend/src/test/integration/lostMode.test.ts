import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Lost mode on a real database with a fake agent socket: who may mark a
// laptop missing, what the agent is told (now, or when it next connects),
// the audit trail, and the "missing laptop is online" alert.

const emitted: { deviceId: string; event: string; payload: unknown }[] = [];
const connected = new Set<string>();
const notified: { orgId: string; text: string }[] = [];

vi.mock("../../modules/device/agentConnection", () => ({
  connectedAgentFor: () => Promise.reject(new Error("not used here")),
  agentSocketIfConnected: (deviceId: string) =>
    Promise.resolve(connected.has(deviceId) ? { emit: (event: string, payload: unknown) => emitted.push({ deviceId, event, payload }) } : null),
}));

vi.mock("../../modules/notification/notifier", () => ({
  notifyOrg: (orgId: string, n: { html: string }) => notified.push({ orgId, text: n.html }),
  toPlainText: (s: string) => s,
}));

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let lostModeService: typeof import("../../modules/lostmode/lostmode.service").lostModeService;

let admin: { id: string; email: string };
let viewer: { id: string; email: string };
let acme: string;
let laptop: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ lostModeService } = await import("../../modules/lostmode/lostmode.service"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  emitted.length = 0;
  notified.length = 0;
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
const mark = (body: object, user = admin) => request(app).put(`/api/orgs/${acme}/devices/${laptop}/lost-mode`).set(as(user)).send(body);
const unmark = (user = admin) => request(app).delete(`/api/orgs/${acme}/devices/${laptop}/lost-mode`).set(as(user));
const device = () => prisma.device.findUniqueOrThrow({ where: { id: laptop } });

describe("marking a laptop missing", () => {
  it("records it, tells a connected agent at once, and audits it", async () => {
    connected.add(laptop);
    const res = await mark({ message: "Reward offered.", contact: "ada@acme.example" });
    expect(res.status).toBe(200);
    expect((res.body as { data: { delivered: boolean } }).data.delivered).toBe(true);

    const row = await device();
    expect(row.lostAt).not.toBeNull();
    expect(row.lostMessage).toBe("Reward offered.");
    expect(row.lostContact).toBe("ada@acme.example");
    expect(emitted).toEqual([{ deviceId: laptop, event: "lost:set", payload: { active: true, message: "Reward offered.", contact: "ada@acme.example", trackLocation: false } }]);

    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "LOST_MODE_SET" } });
    expect(entry.outcome).toBe("SUCCESS");
  });

  it("still records it when the laptop is off, and says it was not delivered yet", async () => {
    const res = await mark({ contact: "ada@acme.example" });
    expect(res.status).toBe(200);
    expect((res.body as { data: { delivered: boolean } }).data.delivered).toBe(false);
    expect((await device()).lostAt).not.toBeNull();
    expect(emitted).toHaveLength(0);
  });

  it("needs a way for a finder to get in touch", async () => {
    expect((await mark({ message: "hi" })).status).toBe(400);
    expect((await mark({ contact: "   " })).status).toBe(400);
    expect((await device()).lostAt).toBeNull();
  });

  it("keeps the messages short and plain", async () => {
    expect((await mark({ contact: "x".repeat(121) })).status).toBe(400);
    expect((await mark({ contact: "ok", message: "x".repeat(301) })).status).toBe(400);
    expect((await mark({ contact: "ok\u0007" })).status).toBe(400);
  });

  it("is not available to a viewer", async () => {
    expect((await mark({ contact: "me" }, viewer)).status).toBe(403);
    expect((await device()).lostAt).toBeNull();
  });

  it("keeps the original time when the message is edited", async () => {
    await mark({ contact: "first" });
    const first = (await device()).lostAt;
    await mark({ contact: "second" });
    const after = await device();
    expect(after.lostAt).toEqual(first);
    expect(after.lostContact).toBe("second");
  });
});

describe("marking it found", () => {
  it("clears it and tells a connected agent to stop", async () => {
    await mark({ contact: "ada" });
    connected.add(laptop);
    const res = await unmark();
    expect(res.status).toBe(200);
    const row = await device();
    expect(row.lostAt).toBeNull();
    expect(row.lostMessage).toBeNull();
    expect(emitted.at(-1)).toEqual({ deviceId: laptop, event: "lost:set", payload: { active: false, message: "", contact: "", trackLocation: false } });
    expect(await prisma.auditEvent.count({ where: { action: "LOST_MODE_CLEARED" } })).toBe(1);
  });

  it("is not available to a viewer", async () => {
    await mark({ contact: "ada" });
    expect((await unmark(viewer)).status).toBe(403);
    expect((await device()).lostAt).not.toBeNull();
  });
});

describe("a missing laptop connecting", () => {
  it("is told again and the organization is alerted, at most every 15 minutes", async () => {
    await mark({ message: "Call me", contact: "ada" });
    connected.add(laptop);

    await lostModeService.onAgentConnected(laptop, 1_000_000);
    expect(emitted).toHaveLength(1);
    expect(notified).toHaveLength(1);
    expect(notified[0].text).toContain("Laptop");
    expect(notified[0].text).toContain("marked missing");

    await lostModeService.onAgentConnected(laptop, 1_000_000 + 60_000);
    expect(emitted).toHaveLength(2);
    expect(notified).toHaveLength(1);

    await lostModeService.onAgentConnected(laptop, 1_000_000 + 16 * 60_000);
    expect(notified).toHaveLength(2);
  });

  it("does nothing for a laptop that is not missing", async () => {
    connected.add(laptop);
    await lostModeService.onAgentConnected(laptop);
    expect(emitted).toHaveLength(0);
    expect(notified).toHaveLength(0);
  });
});
