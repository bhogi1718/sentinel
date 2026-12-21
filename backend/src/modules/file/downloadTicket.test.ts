import { beforeEach, describe, expect, it } from "vitest";
import { DOWNLOAD_TICKET_TTL_MS, downloadTickets } from "./downloadTicket";

const ticket = { userId: "u1", email: "a@b.com", orgId: "o1", deviceId: "d1", path: "Documents/notes.txt" };

beforeEach(() => downloadTickets.clear());

describe("download tickets", () => {
  it("returns what was issued, once", () => {
    const id = downloadTickets.issue(ticket);

    expect(downloadTickets.consume(id)).toEqual(ticket);
    expect(downloadTickets.consume(id)).toBeNull();
  });

  it("is unknown after the time limit, and cannot be tried again", () => {
    const now = Date.now();
    const id = downloadTickets.issue(ticket, now);

    expect(downloadTickets.consume(id, now + DOWNLOAD_TICKET_TTL_MS + 1)).toBeNull();
    expect(downloadTickets.consume(id, now)).toBeNull();
  });

  it("does not accept an id it never issued", () => {
    expect(downloadTickets.consume("not-a-ticket")).toBeNull();
  });

  it("issues a different id each time", () => {
    expect(downloadTickets.issue(ticket)).not.toBe(downloadTickets.issue(ticket));
  });
});
