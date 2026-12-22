import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Forgotten passwords on a real database, with the email provider stubbed:
// the same answer for known and unknown addresses, one live single-use link,
// expiry, and that resetting signs everything out and clears a lockout.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;

const EMAIL = "lena@example.com";
const OLD_PASSWORD = "the-old-password";
const NEW_PASSWORD = "a-brand-new-password";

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

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await database.reset();
  fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  await request(app).post("/api/auth/signup").send({ name: "Lena", email: EMAIL, password: OLD_PASSWORD, organizationName: "Lena Co" });
  // Sign-up sends its own confirmation email; these tests are about resets.
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
  fetchMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const requestReset = (email: string) => request(app).post("/api/auth/password-reset/request").send({ email });
const confirm = (token: string, newPassword = NEW_PASSWORD) =>
  request(app).post("/api/auth/password-reset/confirm").send({ token, newPassword });
const login = (password: string) => request(app).post("/api/auth/login").send({ email: EMAIL, password });

/// Asks for a link and returns the token from the email that was "sent".
async function emailedToken(): Promise<string> {
  fetchMock.mockClear();
  expect((await requestReset(EMAIL)).status).toBe(200);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://api.resend.com/emails");
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
  const body = JSON.parse(init.body as string) as { to: string[]; from: string; text: string };
  expect(body.to).toEqual([EMAIL]);
  const match = /https:\/\/console\.example\.com\/reset-password\?token=([\w-]+)/.exec(body.text);
  expect(match, "the email carries a link to the console").not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/// The 60-second pause between emails, skipped.
const allowAnotherEmail = () => prisma.passwordResetToken.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });

describe("asking for a link", () => {
  it("emails a link, and stores only a hash of it", async () => {
    const token = await emailedToken();
    const stored = await prisma.passwordResetToken.findFirstOrThrow();
    expect(stored.tokenHash).not.toContain(token);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now() + 55 * 60_000);
  });

  it("answers the same for an address with no account, and sends nothing", async () => {
    const known = await requestReset(EMAIL);
    const unknown = await requestReset("nobody@example.com");

    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing for a second request within a minute", async () => {
    await emailedToken();
    fetchMock.mockClear();
    await requestReset(EMAIL);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await prisma.passwordResetToken.count()).toBe(1);
  });

  it("a newer link replaces the older one", async () => {
    const first = await emailedToken();
    await allowAnotherEmail();
    const second = await emailedToken();

    expect((await confirm(first)).status).toBe(400);
    expect((await confirm(second)).status).toBe(200);
  });

  it("does not fail when the email provider is down", async () => {
    fetchMock.mockRejectedValue(new Error("provider down"));
    expect((await requestReset(EMAIL)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  it("refuses something that is not an email address", async () => {
    expect((await requestReset("nope")).status).toBe(400);
  });
});

describe("using a link", () => {
  it("sets the new password, and the old one stops working", async () => {
    const token = await emailedToken();

    expect((await confirm(token)).status).toBe(200);
    expect((await login(NEW_PASSWORD)).status).toBe(200);
    expect((await login(OLD_PASSWORD)).status).toBe(401);
  });

  it("works once", async () => {
    const token = await emailedToken();
    expect((await confirm(token)).status).toBe(200);
    expect((await confirm(token, "yet-another-password")).status).toBe(400);
  });

  it("refuses an expired link, a made-up one, and a weak password", async () => {
    const token = await emailedToken();
    expect((await confirm(token, "short")).status).toBe(400);

    await prisma.passwordResetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await confirm(token)).status).toBe(400);
    expect((await confirm("x".repeat(43))).status).toBe(400);
    expect((await login(OLD_PASSWORD)).status).toBe(200);
  });

  it("signs out every session", async () => {
    const session = (await login(OLD_PASSWORD)).body as { data: { refreshToken: string } };
    const token = await emailedToken();
    await confirm(token);

    const refreshed = await request(app).post("/api/auth/refresh").send({ refreshToken: session.data.refreshToken });
    expect(refreshed.status).toBe(401);
  });

  it("lifts a lockout from earlier wrong guesses", async () => {
    for (let attempt = 0; attempt < 5; attempt++) await login("wrong-password");
    expect((await login(OLD_PASSWORD)).status).toBe(429);

    const token = await emailedToken();
    await confirm(token);

    expect((await login(NEW_PASSWORD)).status).toBe(200);
  });

  it("two requests with the same link cannot both succeed", async () => {
    const token = await emailedToken();
    const results = await Promise.all([confirm(token, "first-new-password"), confirm(token, "second-new-password")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });
});
