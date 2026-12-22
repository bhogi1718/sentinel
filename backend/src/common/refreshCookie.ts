import { Request, Response } from "express";
import { env } from "../config/env";
import { sendSuccess } from "./ApiResponse";
import { ApiError } from "./ApiError";

/// Refresh token in an httpOnly cookie (REFRESH_COOKIE=true), so script on
/// the page - an injected one included - can never read it. See
/// docs/architecture/accounts.md.
///
/// It only works when the browser sees the API on the console's own origin
/// (a Vercel rewrite of /api to the backend): across two sites the cookie
/// would be a third-party cookie, which browsers block. With the setting off
/// (the default) the token travels in the response body as before.
export const REFRESH_COOKIE_NAME = "sentinel_refresh";

/// Cookie requests must carry this header. A cross-site page cannot add a
/// custom header without a CORS preflight the backend refuses, so this backs
/// up SameSite=Strict.
export const CLIENT_HEADER = "x-sentinel-client";

function maxAgeMs(): number {
  const match = /^(\d+)([smhd])$/.exec(env.JWT_REFRESH_EXPIRES_IN);
  if (!match) return 30 * 86_400_000;
  const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "s" | "m" | "h" | "d"];
  return Number(match[1]) * unit;
}

const cookieOptions = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "strict" as const,
  // Only the auth endpoints ever need it.
  path: "/api/auth",
});

export function readRefreshCookie(req: Request): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === REFRESH_COOKIE_NAME) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function clearRefreshCookie(res: Response): void {
  if (env.REFRESH_COOKIE) res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions());
}

/// Sends tokens: in cookie mode the refresh token goes in the cookie and is
/// left out of the body; otherwise the body carries it.
export function sendTokens(res: Response, tokens: { accessToken: string; refreshToken: string }, status = 200): void {
  if (!env.REFRESH_COOKIE) {
    sendSuccess(res, tokens, status);
    return;
  }
  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, { ...cookieOptions(), maxAge: maxAgeMs() });
  sendSuccess(res, { accessToken: tokens.accessToken, sessionInCookie: true }, status);
}

/// The refresh token a request presents: the body's (older clients and
/// non-cookie mode) or, in cookie mode, the cookie's.
export function presentedRefreshToken(req: Request): string {
  const fromBody = (req.body as { refreshToken?: string }).refreshToken;
  if (fromBody) return fromBody;
  if (env.REFRESH_COOKIE) {
    if (!req.headers[CLIENT_HEADER]) throw ApiError.unauthorized("Missing client header");
    const fromCookie = readRefreshCookie(req);
    if (fromCookie) return fromCookie;
  }
  throw ApiError.unauthorized("No refresh token");
}
