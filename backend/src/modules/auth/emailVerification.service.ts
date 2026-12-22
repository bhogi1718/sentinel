import crypto from "crypto";
import { ApiError } from "../../common/ApiError";
import { hashToken } from "../../common/hashToken";
import { appUrl } from "../../config/env";
import { logger } from "../../config/logger";
import { isDemoUser } from "../../demo/demoSetup";
import { emailService } from "../email/email.service";
import { verifyEmailEmail } from "../email/email.templates";
import { authRepository } from "./auth.repository";

/// Confirming that an address belongs to the person who signed up (see
/// docs/architecture/accounts.md). Deliberately does not gate sign-in: with
/// email unset up, or a lost message, that would lock people out of their own
/// account. What it gates is receiving email from Sentinel.

export const VERIFY_LINK_HOURS = 48;
const MIN_SECONDS_BETWEEN_EMAILS = 60;

export const emailVerificationService = {
  /// Whether the account's address is confirmed. The shared demo account
  /// has no inbox, so it counts as confirmed.
  isVerified(user: { email: string; emailVerifiedAt: Date | null }): boolean {
    return user.emailVerifiedAt !== null || isDemoUser(user.email);
  },

  /// Sends the link, for the signed-in user who asked for it. Unlike password
  /// reset this can say what happened: the caller is already authenticated.
  async send(userId: string, now = new Date()): Promise<void> {
    if (!emailService.isConfigured()) {
      throw ApiError.conflict("Email isn't set up on this server yet");
    }
    const user = await authRepository.findUserById(userId);
    if (!user) throw ApiError.unauthorized();
    if (this.isVerified(user)) throw ApiError.conflict("This email address is already confirmed");

    const last = await authRepository.latestVerificationRequestAt(userId);
    if (last && now.getTime() - last.getTime() < MIN_SECONDS_BETWEEN_EMAILS * 1000) {
      throw ApiError.tooManyRequests("A link was just sent. Check your inbox, or try again in a minute.");
    }

    const token = crypto.randomBytes(32).toString("base64url");
    // An older link stops working the moment a newer one is asked for.
    await authRepository.replaceVerificationToken(userId, hashToken(token), new Date(now.getTime() + VERIFY_LINK_HOURS * 3_600_000));
    await emailService.send(verifyEmailEmail(user.email, `${appUrl}/verify-email?token=${token}`, VERIFY_LINK_HOURS));
  },

  /// After sign-up: send quietly, never failing the sign-up.
  sendAfterSignup(userId: string): void {
    if (!emailService.isConfigured()) return;
    void this.send(userId).catch((err: unknown) => {
      logger.error("Could not send the confirmation email", { error: err instanceof Error ? err.message : err });
    });
  },

  /// Marks the address confirmed if the link is real, unused and unexpired.
  /// Needs no sign-in: it is opened from an inbox, perhaps on another device.
  async confirm(token: string, now = new Date()): Promise<void> {
    const record = await authRepository.findVerificationToken(hashToken(token));
    if (!record || record.usedAt || record.expiresAt.getTime() <= now.getTime()) {
      throw ApiError.badRequest("This confirmation link is invalid or has expired. Ask for a new one from the console.");
    }
    if (!(await authRepository.spendVerificationToken(record.id, now))) {
      throw ApiError.badRequest("This confirmation link is invalid or has expired. Ask for a new one from the console.");
    }
    await authRepository.markEmailVerified(record.userId, now);
    await authRepository.deleteVerificationTokensForUser(record.userId);
  },
};
