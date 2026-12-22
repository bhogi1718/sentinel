import { prisma } from "../../prisma/client";
import { OrgDevice } from "./device.types";

// Everything about a device except its token hash - see OrgDevice.
const orgDeviceSelect = {
  id: true,
  orgId: true,
  name: true,
  isOnline: true,
  lastSeenAt: true,
  agentVersion: true,
  lostAt: true,
  lostMessage: true,
  lostContact: true,
  lostTrackLocation: true,
  createdAt: true,
} as const;

export const deviceRepository = {
  /// The device with this id, only if it belongs to this organization.
  findInOrg(orgId: string, deviceId: string): Promise<OrgDevice | null> {
    return prisma.device.findFirst({ where: { id: deviceId, orgId }, select: orgDeviceSelect });
  },

  listForOrg(orgId: string): Promise<OrgDevice[]> {
    return prisma.device.findMany({ where: { orgId }, orderBy: { createdAt: "asc" }, select: orgDeviceSelect });
  },

  listOnline(): Promise<OrgDevice[]> {
    return prisma.device.findMany({ where: { isOnline: true }, select: orgDeviceSelect });
  },

  findByTokenHash(tokenHash: string) {
    return prisma.device.findUnique({ where: { tokenHash } });
  },

  // The two writes below use updateMany so that a device removed while its
  // agent was still connected is simply skipped, rather than failing with
  // "record not found" from the agent's last report or disconnect.

  updateLastSeen(id: string) {
    return prisma.device.updateMany({
      where: { id },
      data: { lastSeenAt: new Date() },
    });
  },

  /// Last-known connection state, kept as a record only - whether a device
  /// is reachable comes from realtime/presence, never from this column.
  setOnlineStatus(id: string, isOnline: boolean, agentVersion?: string | null) {
    return prisma.device.updateMany({
      where: { id },
      data: {
        isOnline,
        ...(isOnline ? { lastSeenAt: new Date() } : {}),
        // Only set when the agent said so; an older agent that doesn't keeps its last value.
        ...(agentVersion ? { agentVersion } : {}),
      },
    });
  },

  /// Deletes the device, scoped to its organization. Its events and commands
  /// go with it (cascade); audit entries keep their copy of its name.
  /// Returns whether a row was deleted.
  async delete(orgId: string, deviceId: string): Promise<boolean> {
    const { count } = await prisma.device.deleteMany({ where: { id: deviceId, orgId } });
    return count > 0;
  },
};
