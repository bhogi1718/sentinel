import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Push notifications on a real database with the push library stubbed:
// only known push services are accepted as endpoints, only Owners and Admins
// of the organization are notified, quiet hours are honored, and a gone
// subscription is forgotten.

const sendNotification = vi.fn();
vi.mock("web-push", () => ({ default: { sendNotification: (...args: unknown[]): unknown => sendNotification(...args) } }));

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let notifyOrg: typeof import("../../modules/notification/notifier").notifyOrg;
let accessTokenFor: typeof import("../authTokens").accessTokenFor;

type U = { id: string; email: string };
let owner: U, viewer: U;
let org: string;

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const endpoint = (n: number) => `https://fcm.googleapis.com/fcm/send/device-${n}`;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  process.env.VAPID_PUBLIC_KEY = "public-key-public-key-public-key";
  process.env.VAPID_PRIVATE_KEY = "private-key-private-key-private-key";
  ({ prisma } = await import("../../prisma/client"));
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
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({});
  const person = (email: string) => prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash: "x" }, select: { id: true, email: true } });
  owner = await person("olga@acme.example");
  viewer = await person("vera@acme.example");
  org = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, orgId: org, role: "OWNER" },
      { userId: viewer.id, orgId: org, role: "VIEWER" },
    ],
  });
});

const as = (u: U) => ({ Authorization: `Bearer ${accessTokenFor(u)}` });
const subscribe = (u: U, ep: string) => request(app).post("/api/push/subscribe").set(as(u)).send({ endpoint: ep, keys: KEYS });
const pushed = () => sendNotification.mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint);

describe("subscribing", () => {
  it("reports the public key and how many devices are subscribed", async () => {
    await subscribe(owner, endpoint(1));
    const res = await request(app).get("/api/push").set(as(owner));
    expect((res.body as { data: unknown }).data).toEqual({ publicKey: "public-key-public-key-public-key", devices: 1 });
  });

  it("accepts only known push services, over https", async () => {
    for (const ep of ["https://evil.example/collect", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://fcm.googleapis.com.evil.example/x", "https://169.254.169.254/latest", "https://user:pw@fcm.googleapis.com/x"]) {
      expect((await subscribe(owner, ep)).status, ep).toBe(400);
    }
    for (const ep of ["https://updates.push.services.mozilla.com/wpush/v2/abc", "https://web.push.apple.com/abc", "https://wns2-par02p.notify.windows.com/w/?token=abc"]) {
      expect((await subscribe(owner, ep)).status, ep).toBe(201);
    }
  });

  it("needs a signed-in user, and keeps at most five devices per person", async () => {
    expect((await request(app).post("/api/push/subscribe").send({ endpoint: endpoint(1), keys: KEYS })).status).toBe(401);
    for (let i = 1; i <= 7; i++) await subscribe(owner, endpoint(i));
    expect(await prisma.pushSubscription.count({ where: { userId: owner.id } })).toBe(5);
  });

  it("unsubscribes only the caller's own device", async () => {
    await subscribe(owner, endpoint(1));
    await request(app).post("/api/push/unsubscribe").set(as(viewer)).send({ endpoint: endpoint(1) });
    expect(await prisma.pushSubscription.count()).toBe(1);
    await request(app).post("/api/push/unsubscribe").set(as(owner)).send({ endpoint: endpoint(1) });
    expect(await prisma.pushSubscription.count()).toBe(0);
  });
});

describe("sending", () => {
  it("notifies Owners and Admins, not Viewers", async () => {
    await subscribe(owner, endpoint(1));
    await subscribe(viewer, endpoint(2));
    notifyOrg(org, { html: "<b>Laptop</b> went offline" });
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
    expect(pushed()).toEqual([endpoint(1)]);
    const payload = JSON.parse(sendNotification.mock.calls[0][1] as string) as { title: string; body: string; url: string };
    expect(payload.body).toBe("Laptop went offline");
    expect(payload.url).toContain(`/o/${org}/alerts`);
  });

  it("holds back during the person's quiet hours", async () => {
    await subscribe(owner, endpoint(1));
    await prisma.membership.updateMany({ where: { userId: owner.id }, data: { quietStartMinute: 0, quietEndMinute: 1439, timezone: "UTC" } });
    notifyOrg(org, { html: "x" });
    await new Promise((r) => setTimeout(r, 150));
    const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    expect(sendNotification).toHaveBeenCalledTimes(minute === 1439 ? 1 : 0);
  });

  it("forgets a subscription the push service says is gone", async () => {
    await subscribe(owner, endpoint(1));
    sendNotification.mockRejectedValue({ statusCode: 410 });
    notifyOrg(org, { html: "x" });
    await vi.waitFor(async () => expect(await prisma.pushSubscription.count()).toBe(0));
  });

  it("keeps it after a temporary failure", async () => {
    await subscribe(owner, endpoint(1));
    sendNotification.mockRejectedValue({ statusCode: 503 });
    notifyOrg(org, { html: "x" });
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(await prisma.pushSubscription.count()).toBe(1);
  });
});
