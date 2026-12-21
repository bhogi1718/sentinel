import { logger } from "../../config/logger";
import { evaluateAlerts } from "../alert/alertEvaluator";
import { deviceRepository } from "../device/device.repository";
import { OrgDevice } from "../device/device.types";
import { metricHistoryRepository, MetricSampleInput } from "./metricHistory.repository";
import { metricsService } from "./metrics.service";
import { SystemMetrics } from "./metrics.types";

/// How often every online laptop is read for the history charts.
export const SAMPLE_EVERY_MS = 60_000;

function percent(used: number, total: number): number {
  return total > 0 ? (used / total) * 100 : 0;
}

export function toSample(device: OrgDevice, metrics: SystemMetrics, sampledAt: Date): MetricSampleInput {
  return {
    orgId: device.orgId,
    deviceId: device.id,
    cpuPercent: metrics.cpuPercent,
    memoryPercent: percent(metrics.memoryUsedBytes, metrics.memoryTotalBytes),
    diskPercent: percent(metrics.diskUsedBytes, metrics.diskTotalBytes),
    batteryPercent: metrics.batteryPercent,
    sampledAt,
  };
}

/// Reads every online device once and stores the readings in one write. A
/// laptop that does not answer is skipped; it just leaves a gap in its chart.
/// Returns how many readings were stored.
export async function sampleOnce(
  fetchMetrics: (device: OrgDevice) => Promise<SystemMetrics> = (device) => metricsService.getMetrics(device),
  now = new Date(),
): Promise<number> {
  const devices = await deviceRepository.listOnline();
  const results = await Promise.allSettled(devices.map((device) => fetchMetrics(device)));

  const samples: MetricSampleInput[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") samples.push(toSample(devices[index], result.value, now));
  });
  return metricHistoryRepository.addSamples(samples);
}

let running = false;

function sampleAndLog(): void {
  // A slow sweep must not pile up behind the next tick.
  if (running) return;
  running = true;
  // Alerts are judged on the readings just stored.
  sampleOnce()
    .then(() => evaluateAlerts())
    .catch((err: unknown) => {
      logger.error("Failed to sample device metrics", { error: err instanceof Error ? err.message : err });
    })
    .finally(() => {
      running = false;
    });
}

/// Samples every minute for as long as the server runs.
export function startMetricsSampler(): void {
  const timer = setInterval(sampleAndLog, SAMPLE_EVERY_MS);
  timer.unref();
}
