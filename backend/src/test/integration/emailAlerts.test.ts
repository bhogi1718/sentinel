import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Alerts by email on a real database, provider stubbed: off until an Admin
// turns it on, only confirmed Owners and Admins get it, and a viewer cannot
// change the setting.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let notifyOrg: typeof import("../../modules/notification/notifier").notifyOrg;
let accessTokenFor: typeof import("../authTokens").accessTokenFor;
let fetchMock: ReturnType<typeof vi.fn>;

type U = { id: string; email: string };
let owner: U, admin: U, unconfirmed: U, viewer: U;
let org: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_FROM = "Sentinel <noreply@example.com>";
  ({ prisma } = await import("../../prisma/client"));
  // Loaded after the settings above: the environment is read once, on import.
  ({ accessTokenFor } = await import("../authTokens"));
  app = (await import("../../app")).createApp();
  ({ notifyOrg } = await import("../../modules/notification/notifier"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const person = (email: string, confirmed: boolean) =>
    prisma.user.create({
      data: { email, name: email.split("@")[0], passwordHash: "x", emailVerifiedAt: confirmed ? new Date() : null },
      select: { id: true, email: true },
    });
  owner = await person("olga@acme.example", true);
  admin = await person("adam@acme.example", true);
  unconfirmed = await person("una@acme.example", false);
  viewer = await person("vera@acme.example", true);
  org = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, orgId: org, role: "OWNER" },
      { userId: admin.id, orgId: org, role: "ADMIN" },
      { userId: unconfirmed.id, orgId: org, role: "ADMIN" },
      { userId: viewer.id, orgId: org, role: "VIEWER" },
    ],
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const as = (u: U) => ({ Authorization: `Bearer ${accessTokenFor(u)}` });
const toggle = (u: U, enabled: boolean) => request(app).put(`/api/orgs/${org}/settings/integrations/email`).set(as(u)).send({ enabled });
const status = (u: U) => request(app).get(`/api/orgs/${org}/settings/integrations`).set(as(u));
const sentTo = () => fetchMock.mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { to: string[] }).to[0]).sort();

describe("email alerts", () => {
  it("sends nothing until an Admin turns them on", async () => {
    notifyOrg(org, { html: "<b>Laptop</b> went offline" });
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("then goes to confirmed Owners and Admins only", async () => {
    expect((await toggle(admin, true)).status).toBe(200);
    notifyOrg(org, { html: "<b>Laptop</b> went offline" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sentTo()).toEqual(["adam@acme.example", "olga@acme.example"]);

    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as { subject: string; text: string };
    expect(body.subject).toBe("Sentinel: Laptop went offline");
    expect(body.text).toContain("Laptop went offline");
  });

  it("stops when turned off again", async () => {
    await toggle(owner, true);
    await toggle(owner, false);
    notifyOrg(org, { html: "x" });
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the setting and how many would get it", async () => {
    await toggle(owner, true);
    const res = await status(viewer);
    expect((res.body as { data: { email: unknown } }).data.email).toEqual({ available: true, enabled: true, recipients: 2 });
  });

  it("cannot be changed by a viewer", async () => {
    expect((await toggle(viewer, true)).status).toBe(403);
  });

  it("escapes message text in the HTML body", async () => {
    await toggle(owner, true);
    notifyOrg(org, { html: "&lt;script&gt; in a device name" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as { html: string };
    expect(body.html).not.toContain("<script>");
  });
});

const mine = (u: U, body: unknown) => request(app).put(`/api/orgs/${org}/settings/my-notifications`).set(as(u)).send(body);

describe("personal preferences", () => {
  it("lets each person opt out, without affecting others", async () => {
    await toggle(owner, true);
    expect((await mine(admin, { emailAlerts: false, quietHours: null })).status).toBe(200);
    notifyOrg(org, { html: "x" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentTo()).toEqual(["olga@acme.example"]);
  });

  it("holds email back during a person's quiet hours", async () => {
    await toggle(owner, true);
    // Quiet all day except the last minute, so it is quiet whenever this runs.
    await mine(admin, { emailAlerts: true, quietHours: { startMinute: 0, endMinute: 1439, timezone: "UTC" } });
    notifyOrg(org, { html: "x" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 100));
    // 23:59 UTC is the one minute that isn't quiet.
    const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    expect(sentTo()).toEqual(minute === 1439 ? ["adam@acme.example", "olga@acme.example"] : ["olga@acme.example"]);
  });

  it("round-trips and any member can read their own", async () => {
    const saved = { emailAlerts: true, quietHours: { startMinute: 1320, endMinute: 420, timezone: "Asia/Kolkata" } };
    expect((await mine(viewer, saved)).status).toBe(200);
    const res = await request(app).get(`/api/orgs/${org}/settings/my-notifications`).set(as(viewer));
    expect((res.body as { data: unknown }).data).toEqual(saved);
  });

  it("refuses bad times and unknown zones", async () => {
    for (const quietHours of [
      { startMinute: -1, endMinute: 10, timezone: "UTC" },
      { startMinute: 0, endMinute: 1440, timezone: "UTC" },
      { startMinute: 0, endMinute: 10, timezone: "Mars/Base" },
    ]) {
      expect((await mine(owner, { emailAlerts: true, quietHours })).status).toBe(400);
    }
  });
});
