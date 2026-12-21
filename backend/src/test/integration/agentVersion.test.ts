import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// The agent's version is stored from its handshake and kept when an older
// agent connects without one.

let database: TestDatabase;
let prisma: PrismaClient;
let repo: typeof import("../../modules/device/device.repository").deviceRepository;
let deviceId: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  ({ deviceRepository: repo } = await import("../../modules/device/device.repository"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  const org = await prisma.organization.create({ data: { name: "Org", slug: "org" } });
  deviceId = (await prisma.device.create({ data: { orgId: org.id, name: "Laptop", tokenHash: "h" } })).id;
});

describe("agent version", () => {
  it("is stored when the agent reports it", async () => {
    await repo.setOnlineStatus(deviceId, true, "0.2.0");
    expect((await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).agentVersion).toBe("0.2.0");
  });

  it("is kept when an agent connects without one, and when it goes offline", async () => {
    await repo.setOnlineStatus(deviceId, true, "0.2.0");
    await repo.setOnlineStatus(deviceId, true);
    await repo.setOnlineStatus(deviceId, false);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).agentVersion).toBe("0.2.0");
  });
});
