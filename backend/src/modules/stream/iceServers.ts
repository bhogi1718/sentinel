import { z } from "zod";
import { env } from "../../config/env";
import { logger } from "../../config/logger";

/// What a browser and the agent's WebRTC need to find a route to each other.
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/// STUN only tells each side its own public address: enough whenever a direct
/// connection is possible, and free.
const DIRECT_ONLY: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478"] }];

/// Relay credentials are handed to viewers and agents, so they are
/// short-lived, and shared for part of that time to save a request per view.
/// A connection lasts at most as long as the viewer's access token.
const CREDENTIAL_TTL_SECONDS = 4 * 60 * 60;
const REUSE_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5_000;

const responseSchema = z.object({
  iceServers: z
    .array(
      z.object({
        urls: z.union([z.string().transform((url) => [url]), z.array(z.string())]),
        username: z.string().optional(),
        credential: z.string().optional(),
      }),
    )
    .min(1),
});

let cached: { servers: IceServer[]; until: number } | undefined;

/// The STUN and TURN servers for a new video connection. Includes the
/// Cloudflare relay when it is configured. If Cloudflare can't be reached the
/// connection is still attempted without the relay.
export async function iceServers(): Promise<IceServer[]> {
  const { CLOUDFLARE_TURN_KEY_ID: keyId, CLOUDFLARE_TURN_API_TOKEN: apiToken } = env;
  if (!keyId || !apiToken) return DIRECT_ONLY;
  if (cached && cached.until > Date.now()) return cached.servers;

  try {
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Cloudflare answered ${response.status}`);
    const { iceServers: servers } = responseSchema.parse(await response.json());
    cached = { servers, until: Date.now() + REUSE_MS };
    return servers;
  } catch (err) {
    logger.error("Couldn't get relay credentials; live video will only work over direct connections", {
      error: err instanceof Error ? err.message : err,
    });
    return DIRECT_ONLY;
  }
}
