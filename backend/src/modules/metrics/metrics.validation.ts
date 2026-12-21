import { z } from "zod";

export const metricsResponseSchema = z.object({
  requestId: z.string().uuid(),
  metrics: z.object({
    cpuPercent: z.number().nonnegative(),
    memoryUsedBytes: z.number().nonnegative(),
    memoryTotalBytes: z.number().nonnegative(),
    diskUsedBytes: z.number().nonnegative(),
    diskTotalBytes: z.number().nonnegative(),
    batteryPercent: z.number().nonnegative().nullable(),
    networkDownloadBytesPerSec: z.number().nonnegative(),
    networkUploadBytesPerSec: z.number().nonnegative(),
    networkTotalReceivedBytes: z.number().nonnegative(),
    networkTotalTransmittedBytes: z.number().nonnegative(),
    pingMs: z.number().nonnegative().nullable(),
  }),
});

/// How far back the history charts look, and how coarsely the readings are
/// averaged to keep each answer to roughly a hundred points.
export const HISTORY_RANGES = {
  "1h": { seconds: 3_600, bucketSeconds: 60 },
  "6h": { seconds: 21_600, bucketSeconds: 240 },
  "24h": { seconds: 86_400, bucketSeconds: 900 },
  "7d": { seconds: 604_800, bucketSeconds: 6_300 },
} as const;

export const metricsHistorySchema = z.object({
  query: z.object({
    range: z.enum(["1h", "6h", "24h", "7d"]).default("1h"),
  }),
});

export type MetricsHistoryQuery = z.infer<typeof metricsHistorySchema>["query"];

export type MetricsResponseInput = z.infer<typeof metricsResponseSchema>;
