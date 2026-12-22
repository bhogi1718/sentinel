import { NextFunction, Request, Response } from "express";
import { ApiError } from "../common/ApiError";
import { setQuery } from "./validateRequest";
import { authService } from "../modules/auth/auth.service";
import { downloadTickets } from "../modules/file/downloadTicket";

export function authGuard(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;

  if (!header || !header.startsWith("Bearer ")) {
    next(ApiError.unauthorized("Missing or malformed Authorization header"));
    return;
  }

  const token = header.slice("Bearer ".length);

  try {
    req.user = authService.verifyAccessToken(token);
    next();
  } catch (err) {
    next(err);
  }
}

/// File downloads are triggered by plain browser navigation, which cannot
/// attach an Authorization header. They authenticate with a single-use,
/// short-lived ticket instead (see modules/file/downloadTicket.ts), so no
/// access token ever appears in a URL. The ticket is bound to one file on
/// one device; it is spent here, and anything that does not match the route
/// is refused.
export function downloadTicketGuard(req: Request, _res: Response, next: NextFunction): void {
  const id = req.query.ticket;
  if (typeof id !== "string" || !id) {
    next(ApiError.unauthorized("Missing download ticket"));
    return;
  }

  const ticket = downloadTickets.consume(id);
  if (!ticket || ticket.orgId !== req.params.orgId || ticket.deviceId !== req.params.deviceId) {
    next(ApiError.unauthorized("This download link is invalid or has expired"));
    return;
  }

  req.user = { id: ticket.userId, email: ticket.email };
  // The file is whatever the ticket was issued for, not what the URL says.
  setQuery(req, { ...req.query, path: ticket.path });
  next();
}
