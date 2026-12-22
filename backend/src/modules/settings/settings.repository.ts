import { secretBox } from "../../common/secretBox";
import { prisma } from "../../prisma/client";

// At most one settings row exists per organization (orgId is unique), and
// none until something is first configured - so reads may return null and
// writes upsert rather than requiring a separate seed step.
//
// The Telegram bot token is encrypted at rest (see common/secretBox.ts);
// everything outside this file sees it in the clear.
export const settingsRepository = {
  async get(orgId: string) {
    const settings = await prisma.organizationSettings.findUnique({ where: { orgId } });
    if (!settings) return settings;
    return {
      ...settings,
      telegramBotToken: settings.telegramBotToken ? secretBox.decrypt(settings.telegramBotToken) : null,
      webhookUrl: settings.webhookUrl ? secretBox.decrypt(settings.webhookUrl) : null,
    };
  },

  setWebhookUrl(orgId: string, url: string) {
    const encrypted = secretBox.encrypt(url);
    return prisma.organizationSettings.upsert({
      where: { orgId },
      create: { orgId, webhookUrl: encrypted },
      update: { webhookUrl: encrypted },
    });
  },

  setEmailAlerts(orgId: string, enabled: boolean) {
    return prisma.organizationSettings.upsert({
      where: { orgId },
      create: { orgId, emailAlerts: enabled },
      update: { emailAlerts: enabled },
    });
  },

  async clearWebhookUrl(orgId: string) {
    await prisma.organizationSettings.updateMany({ where: { orgId }, data: { webhookUrl: null } });
  },

  setTelegramConfig(orgId: string, botToken: string, chatId: string) {
    const encrypted = secretBox.encrypt(botToken);
    return prisma.organizationSettings.upsert({
      where: { orgId },
      create: { orgId, telegramBotToken: encrypted, telegramChatId: chatId },
      update: { telegramBotToken: encrypted, telegramChatId: chatId },
    });
  },

  async clearTelegramConfig(orgId: string) {
    await prisma.organizationSettings.updateMany({
      where: { orgId },
      data: { telegramBotToken: null, telegramChatId: null },
    });
  },

  /// Encrypts tokens saved before encryption existed. Safe to run on every
  /// start: values that are already encrypted are left alone.
  async encryptPlaintextTokens(): Promise<number> {
    const rows = await prisma.organizationSettings.findMany({
      where: { telegramBotToken: { not: null } },
      select: { orgId: true, telegramBotToken: true },
    });

    let encrypted = 0;
    for (const row of rows) {
      if (row.telegramBotToken && !secretBox.isEncrypted(row.telegramBotToken)) {
        await prisma.organizationSettings.update({
          where: { orgId: row.orgId },
          data: { telegramBotToken: secretBox.encrypt(row.telegramBotToken) },
        });
        encrypted++;
      }
    }
    return encrypted;
  },
};
