import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// The event log over HTTP on a real database, with a fake agent behind the
// socket: who may read, what the agent is asked, and that only the asked
// agent's reply counts.

type Emitted = { event: string; payload: { requestId: string; log?: string; level?: string; hours?: number; limit?: number } };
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
let eventLogService: typeof import("../../modules/eventlog/eventlog.service").eventLogService;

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
  ({ eventLogService } = await import("../../modules/eventlog/eventlog.service"));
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
const read = (query = "", user = viewer) => request(app).get(`/api/orgs/${acme}/devices/${laptop}/event-log${query}`).set(as(user));
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;
const entry = { time: "2026-12-22T10:00:00.0000000Z", level: "Error", provider: "Service Control Manager", id: 7034, message: "The service terminated unexpectedly." };

afterEach(() => {
  presence.disconnected(laptop, "socket-laptop");
  presence.disconnected(spare, "socket-spare");
});

describe("reading the event log", () => {
  it("returns what the agent reports, and asks for errors in System over a day by default", async () => {
    answer = ({ payload }) => eventLogService.resolve(laptop, { requestId: payload.requestId, events: [entry] });

    const res = await read();
    expect(res.status).toBe(200);
    expect(dataOf(res)).toEqual([entry]);
    expect(emitted[0]).toMatchObject({ event: "eventlog:request", payload: { log: "System", level: "error", hours: 24, limit: 100 } });
  });

  it("passes the chosen filters on to the agent", async () => {
    answer = ({ payload }) => eventLogService.resolve(laptop, { requestId: payload.requestId, events: [] });
    await read("?log=Application&level=warning&hours=48&limit=20");
    expect(emitted[0].payload).toMatchObject({ log: "Application", level: "warning", hours: 48, limit: 20 });
  });

  it("refuses the Security log and out-of-range values", async () => {
    for (const q of ["?log=Security", "?level=bogus", "?hours=0", "?hours=500", "?limit=1000", "?log=System'%3Bcalc"]) {
      expect((await read(q)).status, q).toBe(400);
    }
    expect(emitted).toHaveLength(0);
  });

  it("passes on an agent's failure", async () => {
    answer = ({ payload }) => eventLogService.resolve(laptop, { requestId: payload.requestId, error: "Could not read the event log" });
    expect((await read()).status).toBe(409);
  });

  it("ignores an answer from a different device's agent", async () => {
    answer = ({ payload }) => {
      eventLogService.resolve(spare, { requestId: payload.requestId, events: [{ ...entry, message: "forged" }] });
      eventLogService.resolve(laptop, { requestId: payload.requestId, events: [entry] });
    };
    const res = await read();
    expect(dataOf<{ message: string }[]>(res).map((e) => e.message)).toEqual([entry.message]);
  });

  it("says so when the laptop is offline", async () => {
    presence.disconnected(laptop, "socket-laptop");
    expect((await read()).status).toBe(409);
  });
});
