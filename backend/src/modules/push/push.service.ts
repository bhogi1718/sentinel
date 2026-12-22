import webpush from "web-push";
import { appUrl, env } from "../../config/env";
import { logger } from "../../config/logger";
import { prisma } from "../../prisma/client";
import { toPreferences } from "../notification/preferences.service";
import { inQuietHours } from "../notification/quietHours";
import { SubscribeInput } from "./push.validation";

/// Push notifications to a phone or browser (Web Push, with VAPID keys).
/// Off unless VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set.

const MAX_DEVICES_PER_USER = 5;
const MAX_BODY = 180;

export const pushService = {
  isConfigured(): boolean {
    return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
  },

  publicKey(): string | null {
    return this.isConfigured() ? (env.VAPID_PUBLIC_KEY ?? null) : null;
  },

  /// One row per browser; subscribing again from the same one updates it
  /// (and may move it to whoever is signed in now).
  async subscribe(userId: string, input: SubscribeInput): Promise<void> {
    await prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: { userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth },
      update: { userId, p256dh: input.keys.p256dh, auth: input.keys.auth },
    });
    const all = await prisma.pushSubscription.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true } });
    const surplus = all.slice(MAX_DEVICES_PER_USER).map((s) => s.id);
    if (surplus.length > 0) await prisma.pushSubscription.deleteMany({ where: { id: { in: surplus } } });
  },

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  },

  async count(userId: string): Promise<number> {
    return prisma.pushSubscription.count({ where: { userId } });
  },

  /// To the Owners and Admins of the organization who subscribed a device,
  /// outside their quiet hours. Logs and swallows its own failures.
  async sendToOrg(orgId: string, text: string, now = new Date()): Promise<void> {
    try {
      if (!this.isConfigured()) return;
      const subscriptions = await prisma.pushSubscription.findMany({
        where: { user: { memberships: { some: { orgId, role: { in: ["OWNER", "ADMIN"] } } } } },
        include: { user: { select: { memberships: { where: { orgId }, take: 1 } } } },
        take: 100,
      });
      const payload = JSON.stringify({
        title: "Sentinel",
        body: text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}…` : text,
        url: `${appUrl}/o/${orgId}/alerts`,
      });
      const options = {
        vapidDetails: { subject: env.VAPID_SUBJECT ?? appUrl, publicKey: env.VAPID_PUBLIC_KEY as string, privateKey: env.VAPID_PRIVATE_KEY as string },
        TTL: 3_600,
        timeout: 10_000,
      };
      await Promise.all(
        subscriptions.map(async (s) => {
          const membership = s.user.memberships[0];
          if (membership && inQuietHours(toPreferences(membership).quietHours, now)) return;
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, options);
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            // The browser unsubscribed or the subscription expired.
            if (status === 404 || status === 410) await prisma.pushSubscription.deleteMany({ where: { id: s.id } });
            else logger.error(`Push notification failed (${status ?? "no status"})`);
          }
        }),
      );
    } catch (err) {
      logger.error("Push notification failed", { error: err instanceof Error ? err.message : err });
    }
  },
};
