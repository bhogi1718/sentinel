import { prisma } from "../../prisma/client";
import { logger } from "../../config/logger";
import { notifyOrg } from "../notification/notifier";
import { OrgDevice } from "../device/device.types";
import { agentSocketIfConnected } from "../device/agentConnection";
import { LostModeInput } from "./lostmode.validation";

/// Marking a laptop missing records it here and tells the agent. If the
/// laptop is off, nothing is lost: the agent is told again every time it
/// connects (see onAgentConnected), and it keeps the state on disk.
///
/// Location is deliberately not collected. It is a separate, opt-in decision.

/// Tell the organization once per this long that a missing laptop is online,
/// however many times it reconnects.
const ALERT_EVERY_MS = 15 * 60_000;
const lastAlert = new Map<string, number>();

function lostPayload(active: boolean, message = "", contact = ""): { active: boolean; message: string; contact: string } {
  return { active, message, contact };
}

export const lostModeService = {
  async activate(device: OrgDevice, input: LostModeInput): Promise<{ delivered: boolean }> {
    await prisma.device.updateMany({
      where: { id: device.id, orgId: device.orgId },
      data: { lostAt: device.lostAt ?? new Date(), lostMessage: input.message, lostContact: input.contact },
    });
    return { delivered: await deliver(device.id, lostPayload(true, input.message, input.contact)) };
  },

  async clear(device: OrgDevice): Promise<{ delivered: boolean }> {
    await prisma.device.updateMany({
      where: { id: device.id, orgId: device.orgId },
      data: { lostAt: null, lostMessage: null, lostContact: null },
    });
    lastAlert.delete(device.id);
    return { delivered: await deliver(device.id, lostPayload(false)) };
  },

  /// Called whenever an agent connects. Re-sends the order (the laptop may
  /// have been off when it was given, or reinstalled) and tells the owners
  /// that a missing laptop has come online, at most every 15 minutes.
  async onAgentConnected(deviceId: string, now = Date.now()): Promise<void> {
    try {
      const device = await prisma.device.findUnique({
        where: { id: deviceId },
        select: { id: true, orgId: true, name: true, lostAt: true, lostMessage: true, lostContact: true },
      });
      if (!device?.lostAt) return;

      await deliver(device.id, lostPayload(true, device.lostMessage ?? "", device.lostContact ?? ""));

      const last = lastAlert.get(device.id) ?? 0;
      if (now - last >= ALERT_EVERY_MS) {
        lastAlert.set(device.id, now);
        notifyOrg(device.orgId, { html: `📍 <b>${escapeHtml(device.name)}</b> is marked missing and has just come online. It is locked and showing your message.` });
      }
    } catch (err) {
      logger.error(`Lost-mode check failed for device ${deviceId}`, { error: err instanceof Error ? err.message : err });
    }
  },
};

async function deliver(deviceId: string, payload: { active: boolean; message: string; contact: string }): Promise<boolean> {
  const socket = await agentSocketIfConnected(deviceId);
  if (!socket) return false;
  socket.emit("lost:set", payload);
  return true;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
