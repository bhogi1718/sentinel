import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Schedules on a real database with a fake agent: who may read, save and
// run (Owners with two-factor only), what the agent is sent, what is kept and
// audited, and that a laptop's refusal or silence is recorded.

type Emitted = { event: string; payload: { requestId: string; body?: string; timeoutSeconds?: number } };
const emitted: Emitted[] = [];
let answer: (sent: Emitted) => void = () => undefined;

vi.mock("../../modules/device/agentConnection", async () => {
  const { ApiError } = await import("../../common/ApiError");
  return {
    connectedAgentFor: (device: { isOnline: boolean }, action: string) => {
      if (!device.isOnline) return Promise.reject(ApiError.conflict(`Device is offline - cannot ${action}`));
      return Promise.resolve({
        emit: (event: string, payload: Emitted["payload"]) => {
          const sent = { event, payload };
          emitted.push(sent);
          setImmediate(() => answer(sent));
        },
      });
    },
  };
});

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let scriptService: typeof import("../../modules/script/script.service").scriptService;
let scheduleService: typeof import("../../modules/script/schedule.service").scheduleService;

let owner: { id: string; email: string };
let ownerNo2fa: { id: string; email: string };
let admin: { id: string; email: string };
let acme: string;
let laptop: string;
let spare: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ scriptService } = await import("../../modules/script/script.service"));
  ({ scheduleService } = await import("../../modules/script/schedule.service"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  emitted.length = 0;
  answer = () => undefined;
  const person = (email: string, totp = false) =>
    prisma.user.create({
      data: { email, name: email.split("@")[0], passwordHash: "not-used", totpEnabledAt: totp ? new Date() : null },
      select: { id: true, email: true },
    });
  owner = await person("olga@acme.example", true);
  ownerNo2fa = await person("otto@acme.example");
  admin = await person("ada@acme.example", true);
  acme = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, orgId: acme, role: "OWNER" },
      { userId: ownerNo2fa.id, orgId: acme, role: "OWNER" },
      { userId: admin.id, orgId: acme, role: "ADMIN" },
    ],
  });
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1", isOnline: true } })).id;
  spare = (await prisma.device.create({ data: { orgId: acme, name: "Spare", tokenHash: "t2", isOnline: true } })).id;
  const { presence } = await import("../../realtime/presence");
  presence.connected(laptop, "s1");
  presence.connected(spare, "s2");
});

afterEach(async () => {
  const { presence } = await import("../../realtime/presence");
  presence.disconnected(laptop, "s1");
  presence.disconnected(spare, "s2");
});

const as = (user: { id: string; email: string }) => ({ Authorization: `Bearer ${accessTokenFor(user)}` });
const base = () => `/api/orgs/${acme}/scripts`;
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;


const sched = (body: object, user = owner) => request(app).post(base() + "/schedules").set(as(user)).send(body);
const MIN = 60_000;
let scriptId: string;
beforeEach(async () => {
  scriptId = (await prisma.script.create({ data: { orgId: acme, name: "Nightly", body: "Get-Date", createdById: owner.id } })).id;
});
const makeDue = (id: string) => prisma.scriptSchedule.update({ where: { id }, data: { nextRunAt: new Date(Date.now() - MIN) } });
const create = async () => dataOf<{ id: string }>(await sched({ scriptId, deviceId: laptop, intervalMinutes: 60 })).id;
const note = async (id: string) => (await prisma.scriptSchedule.findUniqueOrThrow({ where: { id } })).lastNote;

describe("managing schedules", () => {
  it("lets only an Owner with two-factor create, change or delete; Admins can read", async () => {
    expect((await sched({ scriptId, deviceId: laptop, intervalMinutes: 60 }, admin)).status).toBe(403);
    expect((await sched({ scriptId, deviceId: laptop, intervalMinutes: 60 }, ownerNo2fa)).status).toBe(403);
    const id = await create();
    expect((await request(app).get(base() + "/schedules").set(as(admin))).status).toBe(200);
    expect((await request(app).patch(base() + "/schedules/" + id).set(as(admin)).send({ enabled: false })).status).toBe(403);
    expect((await request(app).delete(base() + "/schedules/" + id).set(as(ownerNo2fa))).status).toBe(403);
    expect(await prisma.scriptSchedule.count()).toBe(1);
  });

  it("keeps the interval between 15 minutes and a week", async () => {
    for (const intervalMinutes of [1, 14, 10_081, 1.5]) expect((await sched({ scriptId, deviceId: laptop, intervalMinutes })).status).toBe(400);
    expect((await sched({ scriptId, deviceId: laptop, intervalMinutes: 15 })).status).toBe(201);
  });

  it("only schedules scripts and laptops of this organization", async () => {
    const other = await prisma.organization.create({ data: { name: "Other", slug: "other" } });
    const foreign = await prisma.device.create({ data: { orgId: other.id, name: "Theirs", tokenHash: "t9", isOnline: true } });
    expect((await sched({ scriptId, deviceId: foreign.id, intervalMinutes: 60 })).status).toBe(404);
  });

  it("audits create, change and delete", async () => {
    const id = await create();
    await request(app).patch(base() + "/schedules/" + id).set(as(owner)).send({ enabled: false });
    await request(app).delete(base() + "/schedules/" + id).set(as(owner));
    const actions = (await prisma.auditEvent.findMany({ where: { action: { in: ["SCHEDULE_SAVED", "SCHEDULE_DELETED"] } } })).map((e) => e.action).sort();
    expect(actions).toEqual(["SCHEDULE_DELETED", "SCHEDULE_SAVED", "SCHEDULE_SAVED"]);
  });

  it("is removed with its script", async () => {
    await create();
    await prisma.script.delete({ where: { id: scriptId } });
    expect(await prisma.scriptSchedule.count()).toBe(0);
  });
});

describe("running due schedules", () => {
  it("does nothing before a schedule is due", async () => {
    await create();
    await scheduleService.runDue();
    expect(emitted).toHaveLength(0);
  });

  it("starts a due run as its creator, marks it as scheduled, and moves the next run on", async () => {
    const id = await create();
    await makeDue(id);
    answer = ({ payload }) => scriptService.resolve(laptop, { requestId: payload.requestId, status: "success", exitCode: 0, output: "ok", durationMs: 1 });
    await scheduleService.runDue();
    expect(emitted).toHaveLength(1);
    const run = await prisma.scriptRun.findFirstOrThrow({});
    expect(run).toMatchObject({ scheduleId: id, startedByEmail: owner.email, deviceName: "Laptop" });
    const after = await prisma.scriptSchedule.findUniqueOrThrow({ where: { id } });
    expect(after.lastNote).toBe("Started");
    expect(after.nextRunAt.getTime()).toBeGreaterThan(Date.now() + 59 * MIN);
    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "SCRIPT_RUN" } });
    expect(entry.detail).toMatchObject({ scheduleId: id });
    await scheduleService.runDue();
    expect(emitted).toHaveLength(1);
  });

  it("skips, rather than queues, a run while the laptop is offline", async () => {
    const id = await create();
    await prisma.device.update({ where: { id: laptop }, data: { isOnline: false } });
    await makeDue(id);
    await scheduleService.runDue();
    expect(emitted).toHaveLength(0);
    expect(await prisma.scriptRun.count()).toBe(0);
    expect(await note(id)).toMatch(/^Skipped/);
    expect((await prisma.scriptSchedule.findUniqueOrThrow({ where: { id } })).enabled).toBe(true);
  });

  it("never overlaps itself", async () => {
    const id = await create();
    await makeDue(id);
    await scheduleService.runDue();
    await makeDue(id);
    await scheduleService.runDue();
    expect(emitted).toHaveLength(1);
    expect(await note(id)).toMatch(/still going/);
  });

  it("switches itself off when its creator loses Owner rights or two-factor", async () => {
    const a = await create();
    await makeDue(a);
    await prisma.membership.updateMany({ where: { userId: owner.id, orgId: acme }, data: { role: "ADMIN" } });
    await scheduleService.runDue();
    expect(emitted).toHaveLength(0);
    expect(await prisma.scriptSchedule.findUniqueOrThrow({ where: { id: a } })).toMatchObject({ enabled: false });

    await prisma.membership.updateMany({ where: { userId: owner.id, orgId: acme }, data: { role: "OWNER" } });
    const b = await create();
    await makeDue(b);
    await prisma.user.update({ where: { id: owner.id }, data: { totpEnabledAt: null } });
    await scheduleService.runDue();
    expect(emitted).toHaveLength(0);
    expect(await note(b)).toMatch(/Switched off/);
  });

  it("does not run a schedule that was switched off", async () => {
    const id = await create();
    await request(app).patch(base() + "/schedules/" + id).set(as(owner)).send({ enabled: false });
    await makeDue(id);
    await scheduleService.runDue();
    expect(emitted).toHaveLength(0);
  });

  it("starts each due schedule once even if two ticks overlap", async () => {
    const id = await create();
    await makeDue(id);
    await Promise.all([scheduleService.runDue(), scheduleService.runDue()]);
    expect(emitted).toHaveLength(1);
  });
});
