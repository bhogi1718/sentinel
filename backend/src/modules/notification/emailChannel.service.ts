import { logger } from "../../config/logger";
import { prisma } from "../../prisma/client";
import { emailService } from "../email/email.service";
import { alertNotificationEmail } from "../email/email.templates";
import { inQuietHours } from "./quietHours";
import { toPreferences } from "./preferences.service";
import { settingsRepository } from "../settings/settings.repository";

/// A person gets email only after confirming the address, and only
/// Owners and Admins are written to. Capped so a huge organization cannot
/// turn one alert into a flood.
const MAX_RECIPIENTS = 20;

export const emailChannelService = {
  /// Confirmed Owner and Admin addresses of the organization.
  /// Honors each person's own switch; quiet hours apply only when sending
  /// (`at` given), not when counting who is signed up.
  async recipients(orgId: string, at?: Date): Promise<string[]> {
    const members = await prisma.membership.findMany({
      where: { orgId, role: { in: ["OWNER", "ADMIN"] }, emailAlerts: true, user: { emailVerifiedAt: { not: null } } },
      select: { emailAlerts: true, quietStartMinute: true, quietEndMinute: true, timezone: true, user: { select: { email: true } } },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    return members
      .filter((m) => !at || !inQuietHours(toPreferences(m).quietHours, at))
      .slice(0, MAX_RECIPIENTS)
      .map((m) => m.user.email);
  },

  /// Sends the message if the organization turned email alerts on. Logs and
  /// swallows its own failures, like the other channels.
  async send(orgId: string, text: string): Promise<void> {
    try {
      if (!emailService.isConfigured()) return;
      const settings = await settingsRepository.get(orgId);
      if (!settings?.emailAlerts) return;
      const to = await this.recipients(orgId, new Date());
      await Promise.all(to.map((address) => emailService.send(alertNotificationEmail(address, text))));
    } catch (err) {
      logger.error("Email notification failed", { error: err instanceof Error ? err.message : err });
    }
  },
};
