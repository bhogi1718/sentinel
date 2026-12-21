import { prisma } from "../../prisma/client";

export interface MetricSampleInput {
  orgId: string;
  deviceId: string;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  batteryPercent: number | null;
  sampledAt: Date;
}

export interface MetricPoint {
  at: Date;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  batteryPercent: number | null;
}

interface MetricRow {
  bucket: Date;
  cpu: number;
  memory: number;
  disk: number;
  battery: number | null;
}

export const metricHistoryRepository = {
  /// One write for a whole sweep of devices.
  async addSamples(samples: MetricSampleInput[]): Promise<number> {
    if (samples.length === 0) return 0;
    const { count } = await prisma.metricSample.createMany({ data: samples });
    return count;
  },

  /// The device's readings since `since`, averaged into buckets of
  /// `bucketSeconds` so a week of data is a few hundred points, not ten
  /// thousand. Always filtered by organization as well, so a device id from
  /// another organization matches nothing.
  async history(orgId: string, deviceId: string, since: Date, bucketSeconds: number): Promise<MetricPoint[]> {
    const rows = await prisma.$queryRaw<MetricRow[]>`
      SELECT to_timestamp(floor(extract(epoch FROM "sampledAt") / ${bucketSeconds}) * ${bucketSeconds}) AS bucket,
             avg("cpuPercent")::float8 AS cpu,
             avg("memoryPercent")::float8 AS memory,
             avg("diskPercent")::float8 AS disk,
             avg("batteryPercent")::float8 AS battery
      FROM "metric_samples"
      WHERE "orgId" = ${orgId} AND "deviceId" = ${deviceId} AND "sampledAt" >= ${since}
      GROUP BY 1
      ORDER BY 1`;
    return rows.map((row) => ({
      at: row.bucket,
      cpuPercent: row.cpu,
      memoryPercent: row.memory,
      diskPercent: row.disk,
      batteryPercent: row.battery,
    }));
  },

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const { count } = await prisma.metricSample.deleteMany({ where: { sampledAt: { lt: cutoff } } });
    return count;
  },
};
