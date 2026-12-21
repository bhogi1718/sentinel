import type { Application } from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";
import { totpCode, totpStep } from "../../common/totp";

// Two-factor sign-in through the real HTTP stack and a real Postgres.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;

const EMAIL = "lena@example.com";
const PASSWORD = "the-right-password";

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

let accessToken: string;

beforeEach(async () => {
  await database.reset();
  const signup = await request(app)
    .post("/api/auth/signup")
    .send({ name: "Lena", email: EMAIL, password: PASSWORD, organizationName: "Lena Co" });
  accessToken = (signup.body as { data: { accessToken: string } }).data.accessToken;
});

const authed = () => ({ Authorization: `Bearer ${accessToken}` });

/// Sets two-factor up the way the dashboard does and returns what it shows.
async function turnOnTwoFactor() {
  const setup = await request(app).post("/api/auth/2fa/setup").set(authed());
  expect(setup.status).toBe(200);
  const { secret } = (setup.body as { data: { secret: string } }).data;

  const enable = await request(app)
    .post("/api/auth/2fa/enable")
    .set(authed())
    .send({ code: totpCode(secret, totpStep(Date.now())) });
  expect(enable.status).toBe(200);
  const { recoveryCodes } = (enable.body as { data: { recoveryCodes: string[] } }).data;
  return { secret, recoveryCodes };
}

/// A code the server has not seen: it only accepts steps after the last one used.
async function freshCode(secret: string): Promise<string> {
  await prisma.user.updateMany({ data: { lastTotpStep: null } });
  return totpCode(secret, totpStep(Date.now()));
}

function login(password = PASSWORD) {
  return request(app).post("/api/auth/login").send({ email: EMAIL, password });
}

function answer(challengeToken: string, code: string) {
  return request(app).post("/api/auth/login/2fa").send({ challengeToken, code });
}

async function challengeToken(): Promise<string> {
  const res = await login();
  expect(res.status).toBe(200);
  const data = (res.body as { data: { twoFactorRequired?: boolean; challengeToken?: string } }).data;
  expect(data.twoFactorRequired).toBe(true);
  return data.challengeToken as string;
}

describe("turning two-factor on", () => {
  it("starts off, and keeps signing in with a password alone until a code is confirmed", async () => {
    const status = await request(app).get("/api/auth/2fa").set(authed());
    expect((status.body as { data: object }).data).toEqual({ enabled: false, recoveryCodesLeft: 0 });

    await request(app).post("/api/auth/2fa/setup").set(authed()).expect(200);
    const res = await login();
    expect((res.body as { data: { accessToken?: string } }).data.accessToken).toEqual(expect.any(String));
  });

  it("refuses a wrong code and stores the secret encrypted", async () => {
    const setup = await request(app).post("/api/auth/2fa/setup").set(authed());
    const { secret } = (setup.body as { data: { secret: string } }).data;

    await request(app).post("/api/auth/2fa/enable").set(authed()).send({ code: "000000" }).expect(400);

    const stored = await prisma.user.findFirstOrThrow();
    expect(stored.totpSecret).not.toContain(secret);
    expect(stored.totpEnabledAt).toBeNull();
  });

  it("turns on with a right code and gives ten recovery codes", async () => {
    const { recoveryCodes } = await turnOnTwoFactor();

    expect(recoveryCodes).toHaveLength(10);
    expect(recoveryCodes[0]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const status = await request(app).get("/api/auth/2fa").set(authed());
    expect((status.body as { data: object }).data).toEqual({ enabled: true, recoveryCodesLeft: 10 });
  });
});

describe("signing in with two-factor on", () => {
  it("gives no session for the password alone, only a challenge", async () => {
    await turnOnTwoFactor();

    const res = await login();
    const data = (res.body as { data: Record<string, unknown> }).data;
    expect(Object.keys(data).sort()).toEqual(["challengeToken", "twoFactorRequired"]);
    expect(data.twoFactorRequired).toBe(true);
    expect(typeof data.challengeToken).toBe("string");
  });

  it("signs in with the right code, once", async () => {
    const { secret } = await turnOnTwoFactor();
    const challenge = await challengeToken();
    const code = await freshCode(secret);

    const first = await answer(challenge, code);
    expect(first.status).toBe(200);
    expect((first.body as { data: { accessToken: string } }).data.accessToken).toEqual(expect.any(String));

    const replay = await answer(challenge, code);
    expect(replay.status).toBe(401);
  });

  it("refuses a wrong code", async () => {
    await turnOnTwoFactor();
    expect((await answer(await challengeToken(), "000000")).status).toBe(401);
  });

  it("accepts a recovery code once", async () => {
    const { recoveryCodes } = await turnOnTwoFactor();

    const first = await answer(await challengeToken(), recoveryCodes[0].toLowerCase());
    expect(first.status).toBe(200);
    expect((await answer(await challengeToken(), recoveryCodes[0])).status).toBe(401);
    expect(((await request(app).get("/api/auth/2fa").set(authed())).body as { data: { recoveryCodesLeft: number } }).data.recoveryCodesLeft).toBe(9);
  });

  it("does not take an access token as a challenge", async () => {
    const { secret } = await turnOnTwoFactor();
    const res = await answer(accessToken, await freshCode(secret));
    expect(res.status).toBe(401);
  });

  it("locks the account after five wrong codes, even for the right one", async () => {
    const { secret } = await turnOnTwoFactor();
    const challenge = await challengeToken();

    for (let attempt = 0; attempt < 5; attempt++) await answer(challenge, "000000");

    expect((await answer(challenge, await freshCode(secret))).status).toBe(429);
  });
});

describe("turning two-factor off", () => {
  it("needs the password and a code, then signs in with the password alone again", async () => {
    const { secret } = await turnOnTwoFactor();

    const noCode = await request(app)
      .post("/api/auth/2fa/disable")
      .set(authed())
      .send({ password: PASSWORD, code: "000000" });
    expect(noCode.status).toBe(401);

    const wrongPassword = await request(app)
      .post("/api/auth/2fa/disable")
      .set(authed())
      .send({ password: "not-the-password", code: await freshCode(secret) });
    expect(wrongPassword.status).toBe(401);

    const ok = await request(app)
      .post("/api/auth/2fa/disable")
      .set(authed())
      .send({ password: PASSWORD, code: await freshCode(secret) });
    expect(ok.status).toBe(200);

    expect(await prisma.recoveryCode.count()).toBe(0);
    const res = await login();
    expect((res.body as { data: { accessToken?: string } }).data.accessToken).toEqual(expect.any(String));
  });
});
