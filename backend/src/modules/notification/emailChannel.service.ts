import { logger } from "../../config/logger";
import { prisma } from "../../prisma/client";
import { emailService } from "../email/email.service";
import { alertNotificationEmail } from "../email/email.templates";
import { settingsRepository } from "../settings/settings.repository";

/// A person gets email only after confirming the address, and only
/// Owners and Admins are written to. Capped so a huge organization cannot
/// turn one alert into a flood.
const MAX_RECIPIENTS = 20;

export const emailChannelService = {
  /// Confirmed Owner and Admin addresses of the organization.
  async recipients(orgId: string): Promise<string[]> {
    const members = await prisma.membership.findMany({
      where: { orgId, role: { in: ["OWNER", "ADMIN"] }, user: { emailVerifiedAt: { not: null } } },
      select: { user: { select: { email: true } } },
      orderBy: { createdAt: "asc" },
      take: MAX_RECIPIENTS,
    });
    return members.map((m) => m.user.email);
  },

  /// Sends the message if the organization turned email alerts on. Logs and
  /// swallows its own failures, like the other channels.
  async send(orgId: string, text: string): Promise<void> {
    try {
      if (!emailService.isConfigured()) return;
      const settings = await settingsRepository.get(orgId);
      if (!settings?.emailAlerts) return;
      const to = await this.recipients(orgId);
      await Promise.all(to.map((address) => emailService.send(alertNotificationEmail(address, text))));
    } catch (err) {
      logger.error("Email notification failed", { error: err instanceof Error ? err.message : err });
    }
  },
};
