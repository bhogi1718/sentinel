import { ApiError } from "../../common/ApiError";
import { assertPublicHttpsUrl } from "../../common/publicUrl";
import { logger } from "../../config/logger";
import { settingsRepository } from "../settings/settings.repository";

export type WebhookKind = "discord" | "generic";

const SEND_TIMEOUT_MS = 5_000;
// Discord rejects more than 2000 characters.
const MAX_TEXT = 1_900;

/// Discord webhooks take {content}; Slack, Mattermost, Teams and most
/// automation tools take {text}, so everything else gets that.
export function webhookKind(url: URL): WebhookKind {
  const isDiscordHost = /^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/i.test(url.hostname);
  return isDiscordHost && url.pathname.startsWith("/api/webhooks/") ? "discord" : "generic";
}

export function webhookPayload(kind: WebhookKind, text: string): Record<string, unknown> {
  const body = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
  // Discord: never let a laptop or device name mention @everyone.
  return kind === "discord" ? { content: body, allowed_mentions: { parse: [] } } : { text: body };
}

/// Posts to the webhook. Rejects with the reason; callers decide whether
/// that matters (a test) or only gets logged (a real notification).
async function post(rawUrl: string, text: string): Promise<void> {
  const url = await assertPublicHttpsUrl(rawUrl);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(webhookPayload(webhookKind(url), text)),
    redirect: "manual",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw ApiError.badRequest(`The webhook answered ${response.status}`);
  }
}

export const webhookService = {
  /// Describes a saved or about-to-be-saved URL without revealing the secret
  /// part of it: only the host and kind are ever shown.
  describe(rawUrl: string): { host: string; kind: WebhookKind } {
    const url = new URL(rawUrl);
    return { host: url.hostname, kind: webhookKind(url) };
  },

  async sendTest(rawUrl: string): Promise<void> {
    try {
      await post(rawUrl, "✅ Sentinel is now connected to this webhook.");
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw ApiError.badRequest("Couldn't reach the webhook. Check the address and try again.");
    }
  },

  /// Sends to the organization's webhook, if it has one. Never rejects: a
  /// notification must not fail whatever triggered it.
  async send(orgId: string, text: string): Promise<void> {
    try {
      const settings = await settingsRepository.get(orgId);
      if (!settings?.webhookUrl) return;
      await post(settings.webhookUrl, text);
    } catch (err) {
      logger.error("Failed to send webhook notification", {
        orgId,
        error: err instanceof Error ? err.message : err,
      });
    }
  },
};
