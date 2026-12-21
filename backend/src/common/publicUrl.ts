import dns from "dns/promises";
import net from "net";
import { ApiError } from "./ApiError";

/// Addresses a server-made request must never reach: this machine, private
/// networks, link-local (cloud metadata lives at 169.254.169.254), multicast
/// and the ranges that embed an IPv4 address.
const blocked = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/// True only for a public IP address.
export function isPublicAddress(address: string): boolean {
  let ip = address.replace(/^\[|\]$/g, "");

  // IPv4 written inside IPv6: dotted (::ffff:1.2.3.4) or as the parser
  // normalises it (::ffff:102:304).
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (dotted) {
    ip = dotted[1];
  } else if (hex) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    ip = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }

  if (net.isIPv4(ip)) return !blocked.check(ip, "ipv4");
  if (net.isIPv6(ip)) return !blocked.check(ip, "ipv6");
  return false;
}

export type HostLookup = (hostname: string) => Promise<string[]>;

const systemLookup: HostLookup = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true });
  return results.map((result) => result.address);
};

/// A URL the server may call on a member's behalf: https on the standard
/// port, no embedded login, and every address its name resolves to public.
/// Throws a 400 that says what is wrong. Redirects are never followed by the
/// callers, so a public page cannot bounce the request somewhere private.
export async function assertPublicHttpsUrl(raw: string, lookup: HostLookup = systemLookup): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw ApiError.badRequest("That is not a valid URL");
  }
  if (url.protocol !== "https:") throw ApiError.badRequest("The URL must start with https://");
  if (url.username || url.password) throw ApiError.badRequest("The URL can't contain a username or password");
  if (url.port && url.port !== "443") throw ApiError.badRequest("Only the standard https port (443) is allowed");

  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (net.isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = await lookup(host);
    } catch {
      throw ApiError.badRequest("That address could not be found");
    }
  }

  if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
    throw ApiError.badRequest("That address points to a private or local network, which isn't allowed");
  }
  return url;
}
