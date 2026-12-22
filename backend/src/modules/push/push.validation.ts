import { z } from "zod";

/// The push services browsers use. The endpoint in a subscription is a URL
/// the server will POST to, so it must be one of these and nothing else:
/// otherwise a subscription is a way to make the server call any address.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[\w-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[\w-]+\.push\.apple\.com$/,
  /^[\w.-]+\.notify\.windows\.com$/,
];

export function isPushEndpoint(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.port === "" && !url.username && !url.password && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

const base64url = z.string().min(8).max(200).regex(/^[\w-]+=*$/, "Not base64url");

export const subscribeSchema = z.object({
  body: z.object({
    endpoint: z.string().max(1_000).refine(isPushEndpoint, "Not a known push service"),
    keys: z.object({ p256dh: base64url, auth: base64url }),
  }),
});
export type SubscribeInput = z.infer<typeof subscribeSchema>["body"];

export const unsubscribeSchema = z.object({ body: z.object({ endpoint: z.string().max(1_000) }) });
