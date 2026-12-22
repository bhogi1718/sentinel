import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Saved scripts on a real database with a fake agent: who may read, save and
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
const save = (body: object, user = owner) => request(app).post(base()).set(as(user)).send(body);
const run = (scriptId: string, deviceId = laptop, user = owner) => request(app).post(`${base()}/${scriptId}/run`).set(as(user)).send({ deviceId });
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;
const created = async (body = "Get-Date") => dataOf<{ id: string }>(await save({ name: "Disk report", description: "d", body })).id;

describe("who can do what", () => {
  it("lets an admin read scripts and runs but not change or run them", async () => {
    const id = await created();
    expect((await request(app).get(base()).set(as(admin))).status).toBe(200);
    expect((await request(app).get(`${base()}/runs`).set(as(admin))).status).toBe(200);
    expect((await save({ name: "x", body: "1" }, admin)).status).toBe(403);
    expect((await run(id, laptop, admin)).status).toBe(403);
    expect((await request(app).delete(`${base()}/${id}`).set(as(admin))).status).toBe(403);
    expect(emitted).toHaveLength(0);
  });

  it("makes an owner turn on two-factor sign-in first", async () => {
    const id = await created();
    expect((await save({ name: "x", body: "1" }, ownerNo2fa)).status).toBe(403);
    expect((await run(id, laptop, ownerNo2fa)).status).toBe(403);
    expect((await request(app).delete(`${base()}/${id}`).set(as(ownerNo2fa))).status).toBe(403);
    expect(emitted).toHaveLength(0);
  });
});

describe("saving scripts", () => {
  it("saves, lists, edits and deletes, and audits each without the script text", async () => {
    const id = await created("Get-Process | Select -First 3");
    expect(dataOf<unknown[]>(await request(app).get(base()).set(as(owner)))).toHaveLength(1);

    const edit = await request(app).put(`${base()}/${id}`).set(as(owner)).send({ name: "Disk report", description: "new", body: "Get-Date" });
    expect(edit.status).toBe(200);
    expect(await prisma.script.findUniqueOrThrow({ where: { id } })).toMatchObject({ description: "new", body: "Get-Date" });

    expect((await request(app).delete(`${base()}/${id}`).set(as(owner))).status).toBe(200);
    expect(await prisma.script.count()).toBe(0);

    const entries = await prisma.auditEvent.findMany({ where: { action: { in: ["SCRIPT_SAVED", "SCRIPT_DELETED"] } } });
    expect(entries.map((e) => e.action).sort()).toEqual(["SCRIPT_DELETED", "SCRIPT_SAVED", "SCRIPT_SAVED"]);
    expect(JSON.stringify(entries.map((e) => e.detail))).not.toContain("Get-Process");
  });

  it("refuses a duplicate name", async () => {
    await created();
    expect((await save({ name: "Disk report", body: "1" })).status).toBe(409);
  });

  it("refuses empty, oversized and control-character scripts", async () => {
    expect((await save({ name: "a", body: "   " })).status).toBe(400);
    expect((await save({ name: "a", body: "x".repeat(20_001) })).status).toBe(400);
    expect((await save({ name: "a", body: "ok\u0007" })).status).toBe(400);
    expect((await save({ name: " ", body: "ok" })).status).toBe(400);
    expect(await prisma.script.count()).toBe(0);
  });
});

describe("running a script", () => {
  it("sends the agent the script, answers at once, and fills the run in when the agent reports", async () => {
    const id = await created("Write-Output hi");
    answer = ({ payload }) =>
      scriptService.resolve(laptop, { requestId: payload.requestId, status: "success", exitCode: 0, output: "hi", durationMs: 812 });

    const res = await run(id);
    expect(res.status).toBe(202);
    const runId = dataOf<{ id: string; status: string }>(res).id;
    expect(emitted[0]).toMatchObject({ event: "script:request", payload: { body: "Write-Output hi", timeoutSeconds: 120 } });

    await vi.waitFor(async () => {
      const finished = await prisma.scriptRun.findUniqueOrThrow({ where: { id: runId } });
      expect(finished).toMatchObject({ status: "SUCCESS", exitCode: 0, output: "hi", durationMs: 812, deviceName: "Laptop", startedByEmail: owner.email });
      expect(finished.finishedAt).not.toBeNull();
    });
    const polled = await request(app).get(`${base()}/runs/${runId}`).set(as(admin));
    expect(dataOf<{ status: string }>(polled).status).toBe("SUCCESS");
  });

  it("audits the run with the script's name and hash, not its text", async () => {
    const id = await created("Write-Output secret-looking-text");
    answer = ({ payload }) => scriptService.resolve(laptop, { requestId: payload.requestId, status: "success", exitCode: 0, output: "", durationMs: 1 });
    await run(id);
    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "SCRIPT_RUN" } });
    expect(entry.deviceName).toBe("Laptop");
    expect(entry.detail).toMatchObject({ script: "Disk report" });
    expect((entry.detail as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(entry.detail)).not.toContain("secret-looking-text");
  });

  it("records a laptop that has not opted in as refused", async () => {
    const id = await created();
    answer = ({ payload }) =>
      scriptService.resolve(laptop, { requestId: payload.requestId, status: "refused", output: "This laptop has not allowed remote scripts.", durationMs: 0 });
    const runId = dataOf<{ id: string }>(await run(id)).id;
    await vi.waitFor(async () => {
      expect(await prisma.scriptRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ status: "REFUSED" });
    });
  });

  it("records a failing script's exit code and a timeout", async () => {
    const id = await created();
    answer = ({ payload }) => scriptService.resolve(laptop, { requestId: payload.requestId, status: "failed", exitCode: 3, output: "boom", durationMs: 5 });
    const a = dataOf<{ id: string }>(await run(id)).id;
    answer = ({ payload }) => scriptService.resolve(laptop, { requestId: payload.requestId, status: "timeout", output: "Stopped after 5 seconds", durationMs: 5000 });
    const b = dataOf<{ id: string }>(await run(id)).id;
    await vi.waitFor(async () => {
      expect(await prisma.scriptRun.findUniqueOrThrow({ where: { id: a } })).toMatchObject({ status: "FAILED", exitCode: 3 });
      expect(await prisma.scriptRun.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ status: "TIMEOUT" });
    });
  });

  it("ignores a reply from a different device's agent", async () => {
    const id = await created();
    answer = ({ payload }) => {
      scriptService.resolve(spare, { requestId: payload.requestId, status: "success", exitCode: 0, output: "spoofed", durationMs: 1 });
      scriptService.resolve(laptop, { requestId: payload.requestId, status: "success", exitCode: 0, output: "real", durationMs: 1 });
    };
    const runId = dataOf<{ id: string }>(await run(id)).id;
    await vi.waitFor(async () => {
      expect((await prisma.scriptRun.findUniqueOrThrow({ where: { id: runId } })).output).toBe("real");
    });
  });

  it("refuses an offline laptop, and says so in the audit log", async () => {
    const id = await created();
    await prisma.device.update({ where: { id: laptop }, data: { isOnline: false } });
    expect((await run(id)).status).toBe(409);
    expect(await prisma.scriptRun.count()).toBe(0);
    expect((await prisma.auditEvent.findFirstOrThrow({ where: { action: "SCRIPT_RUN" } })).outcome).toBe("FAILURE");
  });

  it("only runs on this organization's laptops", async () => {
    const id = await created();
    const other = await prisma.organization.create({ data: { name: "Other", slug: "other" } });
    const foreign = await prisma.device.create({ data: { orgId: other.id, name: "Theirs", tokenHash: "t9", isOnline: true } });
    expect((await run(id, foreign.id)).status).toBe(404);
    expect(emitted).toHaveLength(0);
  });

  it("keeps what ran after the script is edited or deleted", async () => {
    const id = await created("Original body");
    answer = ({ payload }) => scriptService.resolve(laptop, { requestId: payload.requestId, status: "success", exitCode: 0, output: "", durationMs: 1 });
    const runId = dataOf<{ id: string }>(await run(id)).id;
    await request(app).put(`${base()}/${id}`).set(as(owner)).send({ name: "Disk report", body: "Changed body" });
    await request(app).delete(`${base()}/${id}`).set(as(owner));
    expect(await prisma.scriptRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ body: "Original body", scriptName: "Disk report", scriptId: null });
  });

  it("shows a run that never reported back as failed instead of running forever", async () => {
    const id = await created();
    const runId = dataOf<{ id: string }>(await run(id)).id;
    await prisma.scriptRun.update({ where: { id: runId }, data: { startedAt: new Date(Date.now() - 16 * 60_000) } });
    const runs = dataOf<{ id: string; status: string }[]>(await request(app).get(`${base()}/runs`).set(as(owner)));
    expect(runs.find((r) => r.id === runId)?.status).toBe("FAILED");
  });
});
