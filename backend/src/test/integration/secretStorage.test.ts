import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Secrets saved by the server are encrypted in the database, against a real
// Postgres.

let database: TestDatabase;
let prisma: PrismaClient;
let settingsRepository: typeof import("../../modules/settings/settings.repository").settingsRepository;
let orgId: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  ({ settingsRepository } = await import("../../modules/settings/settings.repository"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  orgId = (await prisma.organization.create({ data: { name: "Acme", slug: "acme-test" } })).id;
});

describe("the Telegram bot token", () => {
  it("is stored encrypted and read back in the clear", async () => {
    await settingsRepository.setTelegramConfig(orgId, "123456:ABC-secret-token", "42");

    const raw = await prisma.organizationSettings.findUniqueOrThrow({ where: { orgId } });
    expect(raw.telegramBotToken).not.toContain("secret-token");
    expect((await settingsRepository.get(orgId))?.telegramBotToken).toBe("123456:ABC-secret-token");
  });

  it("is encrypted on start if it was saved in plain text, and only once", async () => {
    await prisma.organizationSettings.create({ data: { orgId, telegramBotToken: "old-plain-token", telegramChatId: "42" } });

    expect(await settingsRepository.encryptPlaintextTokens()).toBe(1);
    const raw = await prisma.organizationSettings.findUniqueOrThrow({ where: { orgId } });
    expect(raw.telegramBotToken).not.toContain("old-plain-token");
    expect((await settingsRepository.get(orgId))?.telegramBotToken).toBe("old-plain-token");

    expect(await settingsRepository.encryptPlaintextTokens()).toBe(0);
  });
});
