import { logger } from "../../config/logger";
import { telegramService } from "../telegram/telegram.service";
import { formatAlertMessage, formatResolvedMessage } from "../telegram/telegram.messages";
import { alertRepository, Breach } from "./alert.repository";

/// Compares every enabled rule with the latest readings, opens an alert when
/// a laptop starts breaching one, and resolves it when it stops. Run after
/// each sampling sweep. Telegram is told about both changes; a laptop that
/// stays in breach is announced once, not every minute.
export async function evaluateAlerts(now = new Date()): Promise<{ fired: number; resolved: number }> {
  const rules = await alertRepository.allEnabledRules();
  const open = await alertRepository.openAlerts();

  const breachedKeys = new Set<string>();
  let fired = 0;

  for (const rule of rules) {
    const breaches: Breach[] =
      rule.kind === "OFFLINE_FOR" ? await alertRepository.offlineBreaches(rule, now) : await alertRepository.metricBreaches(rule, now);

    for (const breach of breaches) {
      const key = `${rule.id}:${breach.deviceId}`;
      breachedKeys.add(key);
      if (open.some((alert) => alert.ruleId === rule.id && alert.deviceId === breach.deviceId)) continue;

      try {
        const alert = await alertRepository.create({
          orgId: rule.orgId,
          ruleId: rule.id,
          deviceId: breach.deviceId,
          value: breach.value,
          firedAt: now,
        });
        fired++;
        void telegramService.sendMessage(rule.orgId, formatAlertMessage(alert.device.name, rule.kind, rule.threshold, breach.value));
      } catch (err) {
        // The one-open-alert index refusing a duplicate is fine; anything else is not.
        if ((err as { code?: string }).code !== "P2002") throw err;
      }
    }
  }

  // An open alert is resolved when its laptop no longer breaches its rule,
  // or when its rule was switched off.
  const enabled = new Set(rules.map((rule) => rule.id));
  const toResolve = open.filter((alert) => !enabled.has(alert.ruleId) || !breachedKeys.has(`${alert.ruleId}:${alert.deviceId}`));
  await alertRepository.resolve(toResolve.map((alert) => alert.id), now);

  for (const alert of toResolve) {
    const rule = rules.find((r) => r.id === alert.ruleId);
    if (!rule) continue; // switched off: resolved quietly
    const full = await alertRepository.findInOrg(alert.orgId, alert.id);
    if (full) void telegramService.sendMessage(alert.orgId, formatResolvedMessage(full.device.name, rule.kind));
  }

  if (fired > 0 || toResolve.length > 0) logger.info(`Alerts: ${fired} fired, ${toResolve.length} resolved`);
  return { fired, resolved: toResolve.length };
}
