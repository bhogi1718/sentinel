import type { Application } from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Repeated wrong passwords lock the account, through the real HTTP stack and
// a real Postgres.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;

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
  await request(app)
    .post("/api/auth/signup")
    .send({ name: "Lena", email: "lena@example.com", password: "the-right-password", organizationName: "Lena Co" });
});

function login(password: string) {
  return request(app).post("/api/auth/login").send({ email: "lena@example.com", password });
}

describe("sign-in lockout", () => {
  it("locks the account after five wrong passwords, even for the right one", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await login("wrong-password")).status).toBe(401);
    }

    const locked = await login("the-right-password");
    expect(locked.status).toBe(429);
    expect(await prisma.user.findFirstOrThrow()).toMatchObject({ failedLoginCount: 0 });
  });

  it("starts the count over after a correct password", async () => {
    for (let attempt = 0; attempt < 4; attempt++) await login("wrong-password");
    expect((await login("the-right-password")).status).toBe(200);
    expect(await prisma.user.findFirstOrThrow()).toMatchObject({ failedLoginCount: 0, lockedUntil: null });

    for (let attempt = 0; attempt < 4; attempt++) await login("wrong-password");
    expect((await login("the-right-password")).status).toBe(200);
  });

  it("lets the person in once the lock has ended", async () => {
    for (let attempt = 0; attempt < 5; attempt++) await login("wrong-password");
    await prisma.user.updateMany({ data: { lockedUntil: new Date(Date.now() - 1000) } });

    expect((await login("the-right-password")).status).toBe(200);
  });
});
