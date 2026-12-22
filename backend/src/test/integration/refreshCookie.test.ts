import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Cookie mode (REFRESH_COOKIE=true): the refresh token lives only in an
// httpOnly cookie, is never in a response body, and the cookie endpoints
// refuse requests that do not carry the client header.

vi.hoisted(() => {
  process.env.REFRESH_COOKIE = "true";
});

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
const PASSWORD = "current-password-123";
const HEADER = { "X-Sentinel-Client": "console" };
let email: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  email = "ada@example.com";
  await prisma.user.create({ data: { email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
});

const setCookies = (res: request.Response): string[] => (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
const cookieValue = (res: request.Response): string => {
  const line = setCookies(res).find((c) => c.startsWith("sentinel_refresh="));
  return line ? line.split(";")[0] : "";
};
const login = () => request(app).post("/api/auth/login").send({ email, password: PASSWORD });

describe("signing in", () => {
  it("sets an httpOnly, strict, path-limited cookie and keeps the token out of the body", async () => {
    const res = await login();
    expect(res.status).toBe(200);
    const body = res.body as { data: Record<string, unknown> };
    expect(body.data.accessToken).toEqual(expect.any(String));
    expect(body.data).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(res.body)).not.toContain(cookieValue(res).split("=")[1]);
    const line = setCookies(res).find((c) => c.startsWith("sentinel_refresh="))!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=Strict/i);
    expect(line).toMatch(/Path=\/api\/auth/);
    expect(line).toMatch(/Max-Age=2592000/);
  });

  it("sets no cookie for a two-factor challenge", async () => {
    await prisma.user.update({ where: { email }, data: { totpSecret: "x", totpEnabledAt: new Date() } });
    const res = await login();
    expect((res.body as { data: { twoFactorRequired?: boolean } }).data.twoFactorRequired).toBe(true);
    expect(setCookies(res)).toHaveLength(0);
  });
});

describe("refreshing", () => {
  it("rotates the cookie and returns a new access token", async () => {
    const first = cookieValue(await login());
    const res = await request(app).post("/api/auth/refresh").set(HEADER).set("Cookie", first).send({});
    expect(res.status).toBe(200);
    expect((res.body as { data: { accessToken: string } }).data.accessToken).toEqual(expect.any(String));
    const next = cookieValue(res);
    expect(next).not.toBe("");
    expect(next).not.toBe(first);
  });

  it("refuses a cookie request without the client header", async () => {
    const cookie = cookieValue(await login());
    expect((await request(app).post("/api/auth/refresh").set("Cookie", cookie).send({})).status).toBe(401);
  });

  it("refuses when there is no cookie", async () => {
    expect((await request(app).post("/api/auth/refresh").set(HEADER).send({})).status).toBe(401);
  });

  it("detects a copied cookie being replayed, ends the sign-in and clears the cookie", async () => {
    const first = cookieValue(await login());
    const rotated = cookieValue(await request(app).post("/api/auth/refresh").set(HEADER).set("Cookie", first).send({}));
    const replay = await request(app).post("/api/auth/refresh").set(HEADER).set("Cookie", first).send({});
    expect(replay.status).toBe(401);
    expect(setCookies(replay).some((c) => /^sentinel_refresh=;/.test(c))).toBe(true);
    // The sign-in is over for the real owner too.
    expect((await request(app).post("/api/auth/refresh").set(HEADER).set("Cookie", rotated).send({})).status).toBe(401);
  });
});

describe("signing out", () => {
  it("revokes the session and clears the cookie", async () => {
    const cookie = cookieValue(await login());
    const out = await request(app).post("/api/auth/logout").set(HEADER).set("Cookie", cookie).send({});
    expect(out.status).toBe(200);
    expect(setCookies(out).some((c) => /^sentinel_refresh=;/.test(c))).toBe(true);
    expect((await request(app).post("/api/auth/refresh").set(HEADER).set("Cookie", cookie).send({})).status).toBe(401);
  });

  it("works without a cookie too", async () => {
    expect((await request(app).post("/api/auth/logout").send({})).status).toBe(200);
  });
});
