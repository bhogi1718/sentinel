import { z } from "zod";
import { prisma } from "../../prisma/client";

/// Where a missing laptop says it is. Nothing is stored unless the laptop is
/// marked missing AND the person who marked it asked for location, so a
/// laptop that is not missing can never leave a trail here, whatever its
/// agent sends. Marking it found deletes every point.
const KEEP = 50;

const POSITION = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(1_000_000).default(0),
  source: z.string().max(40).default(""),
});
const FAILURE = z.object({ error: z.string().min(1).max(300) });

export const locationReportSchema = z.union([POSITION, FAILURE]);

export const locationService = {
  async record(deviceId: string, payload: z.infer<typeof locationReportSchema>): Promise<boolean> {
    const device = await prisma.device.findUnique({ where: { id: deviceId }, select: { lostAt: true, lostTrackLocation: true } });
    if (!device?.lostAt || !device.lostTrackLocation) return false;

    await prisma.deviceLocation.create({
      data:
        "error" in payload
          ? { deviceId, error: payload.error }
          : {
              deviceId,
              latitude: payload.latitude,
              longitude: payload.longitude,
              accuracyMeters: Math.round(payload.accuracyMeters),
              source: payload.source,
            },
    });
    // Keep only the latest KEEP.
    const old = await prisma.deviceLocation.findMany({
      where: { deviceId },
      orderBy: { capturedAt: "desc" },
      skip: KEEP,
      select: { id: true },
    });
    if (old.length > 0) await prisma.deviceLocation.deleteMany({ where: { id: { in: old.map((row) => row.id) } } });
    return true;
  },

  async forDevice(deviceId: string, limit = 20) {
    const device = await prisma.device.findUnique({ where: { id: deviceId }, select: { lostAt: true, lostTrackLocation: true } });
    const requested = Boolean(device?.lostAt && device.lostTrackLocation);
    const points = requested
      ? await prisma.deviceLocation.findMany({
          where: { deviceId },
          orderBy: { capturedAt: "desc" },
          take: limit,
          select: { id: true, latitude: true, longitude: true, accuracyMeters: true, source: true, error: true, capturedAt: true },
        })
      : [];
    return { requested, points };
  },

  clear(deviceId: string) {
    return prisma.deviceLocation.deleteMany({ where: { deviceId } });
  },
};
