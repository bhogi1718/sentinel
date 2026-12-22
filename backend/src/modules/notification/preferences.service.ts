import { prisma } from "../../prisma/client";

/// One person's email settings for one organization (a person can be in
/// several, and want different things from each).
export interface NotificationPreferences {
  emailAlerts: boolean;
  quietHours: { startMinute: number; endMinute: number; timezone: string } | null;
}

export const preferencesService = {
  async get(userId: string, orgId: string): Promise<NotificationPreferences> {
    const m = await prisma.membership.findUniqueOrThrow({ where: { userId_orgId: { userId, orgId } } });
    return toPreferences(m);
  },

  async set(userId: string, orgId: string, prefs: NotificationPreferences): Promise<NotificationPreferences> {
    const m = await prisma.membership.update({
      where: { userId_orgId: { userId, orgId } },
      data: {
        emailAlerts: prefs.emailAlerts,
        quietStartMinute: prefs.quietHours?.startMinute ?? null,
        quietEndMinute: prefs.quietHours?.endMinute ?? null,
        timezone: prefs.quietHours?.timezone ?? null,
      },
    });
    return toPreferences(m);
  },
};

export function toPreferences(m: {
  emailAlerts: boolean;
  quietStartMinute: number | null;
  quietEndMinute: number | null;
  timezone: string | null;
}): NotificationPreferences {
  const quiet =
    m.quietStartMinute !== null && m.quietEndMinute !== null && m.timezone
      ? { startMinute: m.quietStartMinute, endMinute: m.quietEndMinute, timezone: m.timezone }
      : null;
  return { emailAlerts: m.emailAlerts, quietHours: quiet };
}
