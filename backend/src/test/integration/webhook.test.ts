import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// The webhook channel on a real database: who may connect it, that unsafe
// addresses are refused before anything is sent or saved, that the address
// is stored encrypted and never shown back, and that a message reaches it.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let notifyOrg: typeof import("../../modules/notification/notifier").notifyOrg;

type Person = { id: string; email: string };
let owner: Person;
let viewer: Person;
let acme: string;

const HOOK = "https://8.8.8.8/hooks/very-secret-token";

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ notifyOrg } = await import("../../modules/notification/notifier"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await database.reset();
  const person = (email: string) =>
    prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash: "not-used" }, select: { id: true, email: true } });
  owner = await person("olivia@acme.example");
  viewer = await person("vera@acme.example");
  acme = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, orgId: acme, role: "OWNER" },
      { userId: viewer.id, orgId: acme, role: "VIEWER" },
    ],
  });
  // Supertest talks to the app in-process, not through fetch, so this only sees outgoing webhooks.
  fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function as(user: Person) {
  const auth = { Authorization: `Bearer ${accessTokenFor(user)}` };
  return {
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body: object) => request(app).post(url).set(auth).send(body),
    delete: (url: string) => request(app).delete(url).set(auth),
  };
}

const integrations = () => `/api/orgs/${acme}/settings/integrations`;

describe("connecting a webhook", () => {
  it("tests it, saves it encrypted, and shows only its host", async () => {
    const res = await as(owner).post(`${integrations()}/webhook`, { url: HOOK });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [calledUrl, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(calledUrl.toString()).toBe(HOOK);
    expect(init.redirect).toBe("manual");
    expect(JSON.parse(init.body as string)).toEqual({ text: "✅ Sentinel is now connected to this webhook." });

    const stored = await prisma.organizationSettings.findUniqueOrThrow({ where: { orgId: acme } });
    expect(stored.webhookUrl).not.toContain("very-secret-token");

    const status = await as(viewer).get(integrations());
    expect(JSON.stringify(status.body)).not.toContain("very-secret-token");
    expect((status.body as { data: { webhook: object } }).data.webhook).toEqual({ connected: true, host: "8.8.8.8", kind: "generic" });
  });

  it("refuses private addresses without sending or saving anything", async () => {
    for (const url of ["https://127.0.0.1/x", "https://169.254.169.254/latest", "http://8.8.8.8/x", "https://10.0.0.1/x"]) {
      expect((await as(owner).post(`${integrations()}/webhook`, { url })).status, url).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await prisma.organizationSettings.count()).toBe(0);
  });

  it("does not save a webhook that fails its test, and does not echo what it answered", async () => {
    fetchMock.mockResolvedValue(new Response("internal secret page", { status: 500 }));
    const res = await as(owner).post(`${integrations()}/webhook`, { url: HOOK });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain("internal secret page");
    expect(await prisma.organizationSettings.count()).toBe(0);
  });

  it("is for admins and owners only", async () => {
    expect((await as(viewer).post(`${integrations()}/webhook`, { url: HOOK })).status).toBe(403);
    expect((await as(viewer).delete(`${integrations()}/webhook`)).status).toBe(403);
  });

  it("disconnects", async () => {
    await as(owner).post(`${integrations()}/webhook`, { url: HOOK });
    expect((await as(owner).delete(`${integrations()}/webhook`)).status).toBe(200);

    const status = await as(owner).get(integrations());
    expect((status.body as { data: { webhook: object } }).data.webhook).toEqual({ connected: false });
  });
});

describe("sending", () => {
  it("delivers a notification as plain text to the connected webhook", async () => {
    await as(owner).post(`${integrations()}/webhook`, { url: HOOK });
    fetchMock.mockClear();

    notifyOrg(acme, { html: "⚠️ <b>Laptop &amp; Co</b>: disk is 95% full" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ text: "⚠️ Laptop & Co: disk is 95% full" });
  });

  it("sends nothing for an organization with no webhook", async () => {
    notifyOrg(acme, { html: "hello" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not throw when the webhook is down", async () => {
    await as(owner).post(`${integrations()}/webhook`, { url: HOOK });
    fetchMock.mockRejectedValue(new Error("connection refused"));

    expect(() => notifyOrg(acme, { html: "hello" })).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
});
