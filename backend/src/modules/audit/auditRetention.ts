import { logger } from "../../config/logger";
import { authRepository } from "../auth/auth.repository";
import { commandRepository } from "../command/command.repository";
import { eventRepository } from "../event/event.repository";
import { metricHistoryRepository } from "../metrics/metricHistory.repository";
import { auditRepository } from "./audit.repository";

/// How long audit entries are kept. The public demo keeps its own entries
/// for less (see demo/demoSetup.ts).
export const AUDIT_RETENTION_DAYS = 90;

/// How long command and event history is kept: the longest history any plan
/// promises (see the pricing page).
export const HISTORY_RETENTION_DAYS = 90;

/// Metric readings are for the charts: a week.
export const METRIC_RETENTION_DAYS = 7;

const PRUNE_EVERY_MS = 60 * 60_000;

function cutoffFor(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

export async function pruneAuditLog(now = new Date()): Promise<number> {
  return auditRepository.deleteOlderThan(cutoffFor(AUDIT_RETENTION_DAYS, now));
}

export async function pruneHistory(now = new Date()): Promise<{ commands: number; events: number }> {
  const cutoff = cutoffFor(HISTORY_RETENTION_DAYS, now);
  const commands = await commandRepository.deleteOlderThan(cutoff);
  const events = await eventRepository.deleteOlderThan(cutoff);
  return { commands, events };
}

export async function pruneMetricSamples(now = new Date()): Promise<number> {
  return metricHistoryRepository.deleteOlderThan(cutoffFor(METRIC_RETENTION_DAYS, now));
}

async function pruneEverything(): Promise<void> {
  await authRepository.deleteExpiredResetTokens(new Date(Date.now() - 86_400_000));
  await authRepository.deleteExpiredVerificationTokens(new Date(Date.now() - 86_400_000));

  const samples = await pruneMetricSamples();
  if (samples > 0) logger.info(`Removed ${samples} metric readings older than ${METRIC_RETENTION_DAYS} days`);

  const audit = await pruneAuditLog();
  if (audit > 0) logger.info(`Removed ${audit} audit entries older than ${AUDIT_RETENTION_DAYS} days`);

  const { commands, events } = await pruneHistory();
  if (commands > 0 || events > 0) {
    logger.info(`Removed ${commands} commands and ${events} events older than ${HISTORY_RETENTION_DAYS} days`);
  }
}

function pruneAndLog(): void {
  pruneEverything().catch((err: unknown) => {
    logger.error("Failed to prune old history", { error: err instanceof Error ? err.message : err });
  });
}

/// Prunes once now, then hourly for as long as the server runs.
export function startAuditRetention(): void {
  pruneAndLog();
  const timer = setInterval(pruneAndLog, PRUNE_EVERY_MS);
  // Never keep the process alive just for this.
  timer.unref();
}
