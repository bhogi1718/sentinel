import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Agent updates on a real database with a fake agent and a fake GitHub: who
// may see and start an update, what the agent is sent, that the audit log
// records it, and that download links work exactly once. (Verifying the
// signature is the agent's job and is tested in the agent.)

// The environment is read once, when the config module first loads, which the
// static import of authTokens below triggers - so set these before any import.
vi.hoisted(() => {
  process.env.AGENT_RELEASE_REPO = "acme/sentinel";
  process.env.AGENT_RELEASE_TOKEN = "test-token";
});

type Emitted = {
  event: string;
  payload: { requestId: string; manifest?: string; signature?: string; downloads?: Record<string, string> };
};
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

const MANIFEST = '{"version":"0.5.0","files":{}}';
const SIGNATURE = "c2lnbmF0dXJl";
/// What the fake GitHub has published.
let published: { tag: string; assets: string[] }[] = [];
const fetchMock = vi.fn();

function fakeGithub(url: string): Response {
  if (url.startsWith("https://api.github.com/repos/acme/sentinel/releases")) {
    return Response.json(
      published.map((r) => ({
        tag_name: r.tag,
        draft: false,
        prerelease: false,
        assets: r.assets.map((name) => ({ name, url: `https://api.github.com/assets/${r.tag}/${name}` })),
      })),
    );
  }
  if (url.endsWith("/update-manifest.json")) return new Response(MANIFEST);
  if (url.endsWith("/update-manifest.sig")) return new Response(SIGNATURE);
  if (url.includes("/assets/")) return new Response("EXE-BYTES");
  return new Response("not found", { status: 404 });
}

const ALL_ASSETS = ["update-manifest.json", "update-manifest.sig", "sentinel-agent.exe", "sentinel-agent-helper.exe"];

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let presence: typeof import("../../realtime/presence").presence;
let agentUpdateService: typeof import("../../modules/agentupdate/agentupdate.service").agentUpdateService;
let releaseSource: typeof import("../../modules/agentupdate/releaseSource").releaseSource;
let updateTickets: typeof import("../../modules/agentupdate/downloadTickets").updateTickets;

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
  ({ agentUpdateService } = await import("../../modules/agentupdate/agentupdate.service"));
  ({ releaseSource } = await import("../../modules/agentupdate/releaseSource"));
  ({ updateTickets } = await import("../../modules/agentupdate/downloadTickets"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  emitted.length = 0;
  answer = () => undefined;
  published = [{ tag: "agent-v0.5.0", assets: ALL_ASSETS }];
  releaseSource.clearCache();
  updateTickets.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation((input: string | URL | Request) => Promise.resolve(fakeGithub(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)));
  vi.stubGlobal("fetch", fetchMock);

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
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1", isOnline: true, agentVersion: "0.4.0" } })).id;
  spare = (await prisma.device.create({ data: { orgId: acme, name: "Spare", tokenHash: "t2", isOnline: true, agentVersion: "0.4.0" } })).id;
  presence.connected(laptop, "socket-laptop");
  presence.connected(spare, "socket-spare");
});

afterEach(() => {
  presence.disconnected(laptop, "socket-laptop");
  presence.disconnected(spare, "socket-spare");
  vi.unstubAllGlobals();
});

const as = (user: { id: string; email: string }) => ({ Authorization: `Bearer ${accessTokenFor(user)}` });
const status = (user = viewer) => request(app).get(`/api/orgs/${acme}/devices/${laptop}/agent-update`).set(as(user));
const update = (user = admin) => request(app).post(`/api/orgs/${acme}/devices/${laptop}/agent-update`).set(as(user));
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;

describe("update status", () => {
  it("says an update is available when a newer signed release exists", async () => {
    const res = await status();
    expect(res.status).toBe(200);
    expect(dataOf(res)).toEqual({ configured: true, currentVersion: "0.4.0", latestVersion: "0.5.0", updateAvailable: true });
  });

  it("says up to date when the laptop already runs the latest", async () => {
    await prisma.device.update({ where: { id: laptop }, data: { agentVersion: "0.5.0" } });
    expect(dataOf<{ updateAvailable: boolean }>(await status()).updateAvailable).toBe(false);
  });

  it("ignores a release that was published without a signed manifest", async () => {
    published = [{ tag: "agent-v0.6.0", assets: ["sentinel-agent.exe", "sentinel-agent-helper.exe"] }];
    const body = dataOf<{ latestVersion: string | null; updateAvailable: boolean }>(await status());
    expect(body.latestVersion).toBeNull();
    expect(body.updateAvailable).toBe(false);
  });

  it("picks the highest agent release, ignoring other tags", async () => {
    published = [
      { tag: "v9.0.0", assets: ALL_ASSETS },
      { tag: "agent-v0.5.0", assets: ALL_ASSETS },
      { tag: "agent-v0.10.0", assets: ALL_ASSETS },
    ];
    expect(dataOf<{ latestVersion: string }>(await status()).latestVersion).toBe("0.10.0");
  });

  it("survives GitHub being down", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error("network down")));
    const res = await status();
    expect(res.status).toBe(200);
    expect(dataOf<{ updateAvailable: boolean }>(res).updateAvailable).toBe(false);
  });
});

describe("starting an update", () => {
  it("sends the agent the signed manifest and one-time links, and audits it", async () => {
    answer = ({ payload }) => agentUpdateService.resolve(laptop, { requestId: payload.requestId, success: true, version: "0.5.0" });

    const res = await update();
    expect(res.status).toBe(200);
    expect(dataOf(res)).toEqual({ version: "0.5.0" });

    const sent = emitted[0];
    expect(sent.event).toBe("update:request");
    expect(sent.payload.manifest).toBe(MANIFEST);
    expect(sent.payload.signature).toBe(SIGNATURE);
    expect(Object.keys(sent.payload.downloads ?? {}).sort()).toEqual(["sentinel-agent-helper.exe", "sentinel-agent.exe"]);
    for (const url of Object.values(sent.payload.downloads ?? {})) {
      expect(url).toMatch(/\/api\/agent-updates\/download\/[\w-]{40,}$/);
    }

    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "AGENT_UPDATED" } });
    expect(entry.outcome).toBe("SUCCESS");
    expect(entry.detail).toMatchObject({ from: "0.4.0" });
  });

  it("is not available to a viewer", async () => {
    const res = await update(viewer);
    expect(res.status).toBe(403);
    expect(emitted).toHaveLength(0);
  });

  it("refuses when the agent is already up to date", async () => {
    await prisma.device.update({ where: { id: laptop }, data: { agentVersion: "0.5.0" } });
    const res = await update();
    expect(res.status).toBe(409);
    expect(emitted).toHaveLength(0);
  });

  it("passes on the agent's refusal and audits the failure", async () => {
    answer = ({ payload }) =>
      agentUpdateService.resolve(laptop, { requestId: payload.requestId, success: false, error: "The update's signature does not match" });
    const res = await update();
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("signature does not match");
    const entry = await prisma.auditEvent.findFirstOrThrow({ where: { action: "AGENT_UPDATED" } });
    expect(entry.outcome).toBe("FAILURE");
  });

  it("ignores a reply from a different device's agent", async () => {
    answer = ({ payload }) => {
      agentUpdateService.resolve(spare, { requestId: payload.requestId, success: false, error: "spoofed" });
      agentUpdateService.resolve(laptop, { requestId: payload.requestId, success: true, version: "0.5.0" });
    };
    expect((await update()).status).toBe(200);
  });

  it("is refused when the server has no release source configured", async () => {
    const { env } = await import("../../config/env");
    const saved = env.AGENT_RELEASE_REPO;
    (env as { AGENT_RELEASE_REPO?: string }).AGENT_RELEASE_REPO = undefined;
    try {
      expect((await update()).status).toBe(409);
      expect(dataOf<{ configured: boolean }>(await status()).configured).toBe(false);
    } finally {
      (env as { AGENT_RELEASE_REPO?: string }).AGENT_RELEASE_REPO = saved;
    }
  });

  it("works without a token, for a public repository", async () => {
    const { env } = await import("../../config/env");
    const { githubHeaders, updatesConfigured } = await import("../../modules/agentupdate/releaseSource");
    const saved = env.AGENT_RELEASE_TOKEN;
    (env as { AGENT_RELEASE_TOKEN?: string }).AGENT_RELEASE_TOKEN = undefined;
    try {
      expect(updatesConfigured()).toBe(true);
      expect(githubHeaders("application/json").Authorization).toBeUndefined();
    } finally {
      (env as { AGENT_RELEASE_TOKEN?: string }).AGENT_RELEASE_TOKEN = saved;
    }
    expect(githubHeaders("application/json").Authorization).toBe("Bearer test-token");
  });
});

describe("update downloads", () => {
  const ticketPath = async (): Promise<{ path: string; other: string }> => {
    answer = ({ payload }) => agentUpdateService.resolve(laptop, { requestId: payload.requestId, success: true, version: "0.5.0" });
    await update();
    const urls = Object.values(emitted[0].payload.downloads ?? {});
    return { path: new URL(urls[0]).pathname, other: new URL(urls[1]).pathname };
  };

  it("serves the file once, with no login", async () => {
    const { path } = await ticketPath();
    const first = await request(app).get(path);
    expect(first.status).toBe(200);
    expect(first.headers["content-type"]).toContain("application/octet-stream");
    expect(Buffer.from(first.body as Buffer).toString()).toBe("EXE-BYTES");

    expect((await request(app).get(path)).status).toBe(404);
  });

  it("does not serve an unknown or made-up link", async () => {
    expect((await request(app).get("/api/agent-updates/download/not-a-real-ticket")).status).toBe(404);
  });

  it("sends the GitHub token only to GitHub, never to the agent", async () => {
    const { path } = await ticketPath();
    const res = await request(app).get(path);
    expect(JSON.stringify(res.headers)).not.toContain("test-token");
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("/assets/") && !String(c[0]).includes("update-manifest"));
    expect((call?.[1] as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer test-token");
  });
});
