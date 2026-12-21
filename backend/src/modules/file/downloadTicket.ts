import crypto from "crypto";
import { ApiError } from "../../common/ApiError";

/// A browser download is plain navigation, which can't carry an
/// Authorization header. Instead of putting the access token in the URL, the
/// dashboard asks for a ticket: one file on one device, good for one use
/// within a minute. A ticket that leaks into a log or history is worthless
/// by then.
export const DOWNLOAD_TICKET_TTL_MS = 60_000;

/// Tickets live in memory, like the rest of this server's short-lived state;
/// the cap keeps a flood of requests from growing it without bound.
const MAX_TICKETS = 1000;

export interface DownloadTicket {
  userId: string;
  email: string;
  orgId: string;
  deviceId: string;
  path: string;
}

interface StoredTicket extends DownloadTicket {
  expiresAt: number;
}

const tickets = new Map<string, StoredTicket>();

function sweep(now: number): void {
  for (const [id, ticket] of tickets) {
    if (ticket.expiresAt <= now) tickets.delete(id);
  }
}

export const downloadTickets = {
  issue(ticket: DownloadTicket, now = Date.now()): string {
    if (tickets.size >= MAX_TICKETS) sweep(now);
    if (tickets.size >= MAX_TICKETS) throw ApiError.tooManyRequests("Too many downloads requested, try again later");

    const id = crypto.randomBytes(32).toString("base64url");
    tickets.set(id, { ...ticket, expiresAt: now + DOWNLOAD_TICKET_TTL_MS });
    return id;
  },

  /// Removes the ticket whether or not it is still valid, so each one can be
  /// tried exactly once.
  consume(id: string, now = Date.now()): DownloadTicket | null {
    const ticket = tickets.get(id);
    if (!ticket) return null;
    tickets.delete(id);
    if (ticket.expiresAt <= now) return null;
    return { userId: ticket.userId, email: ticket.email, orgId: ticket.orgId, deviceId: ticket.deviceId, path: ticket.path };
  },

  clear(): void {
    tickets.clear();
  },
};
