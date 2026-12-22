import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Confirming an email address on a real database, with the provider stubbed:
// the link is sent at sign-up, works once, expires, replaces older links, and
// never blocks signing in.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let fetchMock: ReturnType<typeof vi.fn>;

const EMAIL = "noor@example.com";
const PASSWORD = "a-long-enough-password";

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_FROM = "Sentinel <noreply@example.com>";
  process.env.APP_URL = "https://console.example.com/";
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const signup = () => request(app).post("/api/auth/signup").send({ name: "Noor", email: EMAIL, password: PASSWORD, organizationName: "Noor Co" });
const confirm = (token: string) => request(app).post("/api/auth/email-verification/confirm").send({ token });
const resend = (accessToken: string) => request(app).post("/api/auth/email-verification/request").set("Authorization", `Bearer ${accessToken}`);
const me = (accessToken: string) => request(app).get("/api/auth/me").set("Authorization", `Bearer ${accessToken}`);
const accessOf = (res: { body: unknown }) => (res.body as { data: { accessToken: string } }).data.accessToken;

/// Signs up and returns the access token and the token from the confirmation email.
async function signedUp(): Promise<{ access: string; token: string }> {
  const res = await signup();
  expect(res.status).toBe(201);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  const body = JSON.parse(init.body as string) as { to: string[]; text: string };
  expect(body.to).toEqual([EMAIL]);
  const match = /https:\/\/console\.example\.com\/verify-email\?token=([\w-]+)/.exec(body.text);
  expect(match, "the email carries a link to the console").not.toBeNull();
  return { access: accessOf(res), token: (match as RegExpExecArray)[1] };
}

const allowAnotherEmail = () => prisma.emailVerificationToken.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });

describe("confirming an address", () => {
  it("emails a link at sign-up, and the address starts unconfirmed", async () => {
    const { access, token } = await signedUp();
    const stored = await prisma.emailVerificationToken.findFirstOrThrow();
    expect(stored.tokenHash).not.toContain(token);
    expect(((await me(access)).body as { data: { emailVerified: boolean } }).data.emailVerified).toBe(false);
  });

  it("does not stop an unconfirmed account signing in", async () => {
    await signedUp();
    expect((await request(app).post("/api/auth/login").send({ email: EMAIL, password: PASSWORD })).status).toBe(200);
  });

  it("confirms with the link, without being signed in", async () => {
    const { access, token } = await signedUp();
    expect((await confirm(token)).status).toBe(200);
    expect(((await me(access)).body as { data: { emailVerified: boolean } }).data.emailVerified).toBe(true);
    expect(await prisma.emailVerificationToken.count()).toBe(0);
  });

  it("works once, and refuses an expired or made-up link", async () => {
    const { token } = await signedUp();
    expect((await confirm("x".repeat(43))).status).toBe(400);
    await prisma.emailVerificationToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await confirm(token)).status).toBe(400);
  });

  it("a link works only once", async () => {
    const { token } = await signedUp();
    expect((await confirm(token)).status).toBe(200);
    expect((await confirm(token)).status).toBe(400);
  });
});

describe("asking for another link", () => {
  it("is refused within a minute of the last one", async () => {
    const { access } = await signedUp();
    expect((await resend(access)).status).toBe(429);
  });

  it("sends a new link that replaces the old one", async () => {
    const { access, token } = await signedUp();
    await allowAnotherEmail();
    fetchMock.mockClear();
    expect((await resend(access)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await confirm(token)).status).toBe(400);
  });

  it("says so when the address is already confirmed", async () => {
    const { access, token } = await signedUp();
    await confirm(token);
    expect((await resend(access)).status).toBe(409);
  });

  it("needs a signed-in user", async () => {
    expect((await request(app).post("/api/auth/email-verification/request")).status).toBe(401);
  });
});

describe("resetting a password", () => {
  it("also confirms the address, since the link went to that inbox", async () => {
    const { access } = await signedUp();
    fetchMock.mockClear();
    await request(app).post("/api/auth/password-reset/request").send({ email: EMAIL });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const token = /reset-password\?token=([\w-]+)/.exec((JSON.parse(init.body as string) as { text: string }).text)?.[1] as string;

    expect((await request(app).post("/api/auth/password-reset/confirm").send({ token, newPassword: "another-long-password" })).status).toBe(200);
    const after = await request(app).post("/api/auth/login").send({ email: EMAIL, password: "another-long-password" });
    expect(((await me(accessOf(after))).body as { data: { emailVerified: boolean } }).data.emailVerified).toBe(true);
    void access;
  });
});
