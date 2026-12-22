import { ApiError } from "../../common/ApiError";
import { assertPublicHttpsUrl } from "../../common/publicUrl";
import { emailService } from "../email/email.service";
import { emailChannelService } from "../notification/emailChannel.service";
import { webhookService } from "../notification/webhook.service";
import { telegramService } from "../telegram/telegram.service";
import { settingsRepository } from "./settings.repository";

export const settingsService = {
  async getIntegrationStatus(orgId: string) {
    const settings = await settingsRepository.get(orgId);
    return {
      telegram: { connected: await telegramService.isConfigured(orgId) },
      // available: whether this server can send email at all; recipients: how
      // many confirmed Owners and Admins would get it.
      email: {
        available: emailService.isConfigured(),
        enabled: settings?.emailAlerts ?? false,
        recipients: (await emailChannelService.recipients(orgId)).length,
      },
      // Only the host: the rest of a webhook address is its secret.
      webhook: settings?.webhookUrl ? { connected: true, ...webhookService.describe(settings.webhookUrl) } : { connected: false },
    };
  },

  /// Verifies the token/chat ID actually work (a real Telegram API call)
  /// before persisting them - a typo'd chat ID would otherwise silently
  /// sit in the database until the next real event fails to deliver.
  async connectTelegram(orgId: string, botToken: string, chatId: string): Promise<void> {
    const result = await telegramService.sendTestMessage(botToken, chatId);
    if (!result.ok) {
      throw ApiError.badRequest(result.error ?? "Could not verify the Telegram bot token and chat ID");
    }

    await settingsRepository.setTelegramConfig(orgId, botToken, chatId);
  },

  /// Checks the address is public, sends a real test message, and only
  /// then saves it (encrypted).
  async connectWebhook(orgId: string, rawUrl: string) {
    const url = await assertPublicHttpsUrl(rawUrl);
    await webhookService.sendTest(url.toString());
    await settingsRepository.setWebhookUrl(orgId, url.toString());
    return webhookService.describe(url.toString());
  },

  async setEmailAlerts(orgId: string, enabled: boolean): Promise<void> {
    if (enabled && !emailService.isConfigured()) {
      throw ApiError.conflict("Email isn't set up on this server yet");
    }
    await settingsRepository.setEmailAlerts(orgId, enabled);
  },

  async disconnectWebhook(orgId: string): Promise<void> {
    await settingsRepository.clearWebhookUrl(orgId);
  },

  async disconnectTelegram(orgId: string): Promise<void> {
    await settingsRepository.clearTelegramConfig(orgId);
  },
};
