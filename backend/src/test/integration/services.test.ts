import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Windows services over HTTP on a real database, with a fake agent behind the
// socket: who may list and who may change, what the audit log records, and
// that only the asked agent's reply counts.

type Emitted = { event: string; payload: { requestId: string; name?: string; action?: string } };
const emitted: Emitted[] = [];
/// What the fake agent answers; set per test.
let answer: (sent: Emitted) => void = () => undefined;

vi.mock("../../modules/device/agentConnection", async () => {
  const { ApiError } = await import("../../common/ApiError");
  return {
    // The real one finds the agent's live socket; here the "agent" is this stub.
    connectedAgentFor: (device: { isOnline: boolean }, action: string) => {
      if (!device.isOnline) return Promise.reject(ApiError.conflict(`Device is offline - cannot ${action}`));
      return Promise.resolve({
        emit: (event: string, payload: Emitted["payload"]) => {
          const sent = { event, payload };
          emitted.push(sent);
          // Reply after the request is registered.
          setImmediate(() => answer(sent));
        },
      });
    },
  };
});

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let presence: typeof import("../../realtime/presence").presence;
let winServiceService: typeof import("../../modules/winservice/winservice.service").winServiceService;

let admin: { id: string; email: string };
let viewer: { id: string; email: string };
let acme: string;
let laptop: string;
let spare: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ presence } = await import("../../realtime/presence"));
  ({ winServiceService } = await import("../../modules/winservice/winservice.service"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  emitted.length = 0;
  answer = () => undefined;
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
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1", isOnline: true } })).id;
  spare = (await prisma.device.create({ data: { orgId: acme, name: "Spare", tokenHash: "t2", isOnline: true } })).id;
  // Whether a laptop is online comes from presence, not the stored column.
  presence.connected(laptop, "socket-laptop");
  presence.connected(spare, "socket-spare");
});

const as = (user: { id: string; email: string }) => ({ Authorization: `Bearer ${accessTokenFor(user)}` });
const list = (user = viewer) => request(app).get(`/api/orgs/${acme}/devices/${laptop}/services`).set(as(user));
const control = (name: string, action: string, user = admin) =>
  request(app).post(`/api/orgs/${acme}/devices/${laptop}/services/${name}/${action}`).set(as(user));
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;

describe("listing services", () => {
  it("returns what the agent reports, to any member", async () => {
    answer = ({ payload }) =>
      winServiceService.resolveList(laptop, {
        requestId: payload.requestId,
        services: [{ name: "Spooler", displayName: "Print Spooler", state: "Running", startType: "Automatic" }],
      });

    const res = await list();
    expect(res.status).toBe(200);
    expect(dataOf(res)).toEqual([{ name: "Spooler", displayName: "Print Spooler", state: "Running", startType: "Automatic" }]);
    expect(emitted[0].event).toBe("services:list:request");
  });

  it("passes on an agent's failure to list", async () => {
    answer = ({ payload }) => winServiceService.resolveList(laptop, { requestId: payload.requestId, error: "Could not list the services" });
    const res = await list();
    expect(res.status).toBe(409);
  });

  it("ignores an answer from a different device's agent", async () => {
    answer = ({ payload }) => {
      winServiceService.resolveList(spare, { requestId: payload.requestId, services: [{ name: "Evil", state: "Running" }] });
      winServiceService.resolveList(laptop, { requestId: payload.requestId, services: [{ name: "Real", state: "Running" }] });
    };
    const res = await list();
    expect(dataOf<{ name: string }[]>(res).map((s) => s.name)).toEqual(["Real"]);
  });
});

afterEach(() => {
  presence.disconnected(laptop, "socket-laptop");
  presence.disconnected(spare, "socket-spare");
});

describe("changing a service", () => {
  const succeed = (state: string) => {
    answer = ({ payload }) => winServiceService.resolveControl(laptop, { requestId: payload.requestId, success: true, state });
  };

  it("sends the agent the service and the action, and audits it", async () => {
    succeed("Running");

    const res = await control("Spooler", "restart");
    expect(res.status).toBe(200);
    expect(dataOf(res)).toEqual({ state: "Running" });
    expect(emitted[0]).toMatchObject({ event: "services:control:request", payload: { name: "Spooler", action: "restart" } });

    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "SERVICE_CONTROLLED" } });
    expect(entry).toMatchObject({ outcome: "SUCCESS", actorId: admin.id, deviceId: laptop });
    expect(entry.detail).toEqual({ service: "Spooler", action: "restart" });
  });

  it("audits a failure with Windows' own reason", async () => {
    answer = ({ payload }) =>
      winServiceService.resolveControl(laptop, { requestId: payload.requestId, success: false, error: "Cannot open Spooler service on computer '.'." });

    const res = await control("Spooler", "stop");
    expect(res.status).toBe(400);

    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "SERVICE_CONTROLLED" } });
    expect(entry.outcome).toBe("FAILURE");
    expect(JSON.stringify(entry.detail)).toContain("Cannot open Spooler service");
  });

  it("is refused for a viewer, and nothing is sent or logged", async () => {
    const res = await control("Spooler", "stop", viewer);
    expect(res.status).toBe(403);
    expect(emitted).toHaveLength(0);
    expect(await prisma.auditEvent.count({ where: { action: "SERVICE_CONTROLLED" } })).toBe(0);
  });

  it("refuses names that could break out of a command, and unknown actions", async () => {
    for (const name of ["a;calc", "x'y", "a%20b", "$(calc)"]) {
      expect((await control(encodeURIComponent(name), "stop")).status, name).toBe(400);
    }
    expect((await control("Spooler", "delete")).status).toBe(400);
    expect(emitted).toHaveLength(0);
  });

  it("says so when the laptop is offline", async () => {
    presence.disconnected(laptop, "socket-laptop");
    expect((await control("Spooler", "start")).status).toBe(409);
  });
});
