import bcrypt from "bcrypt";
import crypto from "crypto";
import { ApiError } from "../../common/ApiError";
import { hashToken } from "../../common/hashToken";
import { appUrl } from "../../config/env";
import { logger } from "../../config/logger";
import { isDemoUser } from "../../demo/demoSetup";
import { disconnectDashboardSockets } from "../../realtime/namespaces/dashboardNamespace";
import { emailService } from "../email/email.service";
import { passwordResetEmail } from "../email/email.templates";
import { authRepository } from "./auth.repository";

/// Forgotten passwords, by emailed link (see docs/architecture/accounts.md).

export const RESET_LINK_MINUTES = 60;
/// A second request inside this window sends nothing: it stops the form
/// being used to flood someone's inbox.
const MIN_SECONDS_BETWEEN_EMAILS = 60;
const BCRYPT_COST = 12;

export const passwordResetService = {
  /// Emails a reset link if the address belongs to an account and email is
  /// set up. Says nothing about which: the caller answers the same way
  /// either way, and the work happens after the answer is sent, so timing
  /// does not reveal it either.
  async request(email: string, now = new Date()): Promise<void> {
    if (!emailService.isConfigured()) {
      logger.warn("Password reset requested but email is not configured (RESEND_API_KEY / EMAIL_FROM)");
      return;
    }

    const user = await authRepository.findUserByEmail(email);
    // Every demo visitor shares one account; its password must not change.
    if (!user || isDemoUser(user.email)) return;

    const last = await authRepository.latestResetRequestAt(user.id);
    if (last && now.getTime() - last.getTime() < MIN_SECONDS_BETWEEN_EMAILS * 1000) return;

    const token = crypto.randomBytes(32).toString("base64url");
    // An older link stops working the moment a newer one is asked for.
    await authRepository.replaceResetToken(user.id, hashToken(token), new Date(now.getTime() + RESET_LINK_MINUTES * 60_000));

    const link = `${appUrl}/reset-password?token=${token}`;
    await emailService.send(passwordResetEmail(user.email, link, RESET_LINK_MINUTES));
  },

  /// Sets the new password if the link is real, unused and unexpired. The
  /// link is spent, every session is signed out, and a lockout from earlier
  /// wrong guesses is cleared (they just proved they own the inbox).
  async confirm(token: string, newPassword: string, now = new Date()): Promise<void> {
    const record = await authRepository.findResetToken(hashToken(token));
    if (!record || record.usedAt || record.expiresAt.getTime() <= now.getTime()) {
      throw ApiError.badRequest("This reset link is invalid or has expired. Ask for a new one.");
    }

    // Spend it first: of two requests with the same link, only one gets past here.
    if (!(await authRepository.spendResetToken(record.id, now))) {
      throw ApiError.badRequest("This reset link is invalid or has expired. Ask for a new one.");
    }

    await authRepository.updatePasswordHash(record.userId, await bcrypt.hash(newPassword, BCRYPT_COST));
    await authRepository.clearFailedLogins(record.userId);
    // They opened a link sent to this address, so it is theirs.
    await authRepository.markEmailVerified(record.userId, now);
    await authRepository.revokeAllRefreshTokensForUser(record.userId);
    await authRepository.deleteResetTokensForUser(record.userId);
    disconnectDashboardSockets(record.userId);
  },
};
