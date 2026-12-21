import { env } from "../../config/env";
import { logger } from "../../config/logger";

const RESEND_URL = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/// Email through Resend's web API (https://resend.com). Off unless
/// RESEND_API_KEY and EMAIL_FROM are set; everything that needs email checks
/// `isConfigured` and behaves sensibly without it.
export const emailService = {
  isConfigured(): boolean {
    return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
  },

  /// Sends one message. Never rejects: callers fire it and move on, and a
  /// provider outage must not fail whatever asked for the email. Returns
  /// whether the provider accepted it.
  async send(email: Email): Promise<boolean> {
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return false;
    try {
      const response = await fetch(RESEND_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
        redirect: "manual",
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!response.ok) {
        // The provider's answer can name the recipient; log the status only.
        logger.error(`Email provider answered ${response.status}`);
        return false;
      }
      return true;
    } catch (err) {
      logger.error("Failed to send email", { error: err instanceof Error ? err.message : err });
      return false;
    }
  },
};
