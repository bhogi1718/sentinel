import crypto from "crypto";
import { ApiError } from "../../common/ApiError";

/// The agent downloads update files over plain HTTPS with no session, so each
/// file gets a one-time link: bound to one device and one file, good for ten
/// minutes. (It is also integrity-checked by the agent, so the link only
/// has to stop strangers from using this server as a free file host.)
const TTL_MS = 10 * 60_000;
const MAX_TICKETS = 200;

interface Stored {
  deviceId: string;
  name: string;
  assetUrl: string;
  expiresAt: number;
}

const tickets = new Map<string, Stored>();

export const updateTickets = {
  issue(deviceId: string, name: string, assetUrl: string, now = Date.now()): string {
    if (tickets.size >= MAX_TICKETS) {
      for (const [id, t] of tickets) if (t.expiresAt <= now) tickets.delete(id);
      if (tickets.size >= MAX_TICKETS) throw ApiError.tooManyRequests("Too many updates requested, try again later");
    }
    const id = crypto.randomBytes(32).toString("base64url");
    tickets.set(id, { deviceId, name, assetUrl, expiresAt: now + TTL_MS });
    return id;
  },

  consume(id: string, now = Date.now()): { name: string; assetUrl: string } | null {
    const ticket = tickets.get(id);
    if (!ticket) return null;
    tickets.delete(id);
    if (ticket.expiresAt <= now) return null;
    return { name: ticket.name, assetUrl: ticket.assetUrl };
  },

  clear(): void {
    tickets.clear();
  },
};
