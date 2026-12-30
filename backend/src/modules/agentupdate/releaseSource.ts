import { env } from "../../config/env";
import { logger } from "../../config/logger";

/// The newest published agent release: its signed manifest and the GitHub
/// asset each file is served from. The backend only relays these; the agent
/// verifies the signature itself, so a wrong answer here cannot install
/// anything.
export interface AgentRelease {
  version: string;
  manifest: string;
  signature: string;
  /// File name -> GitHub asset API url.
  assets: Record<string, string>;
}

export const UPDATE_FILES = ["sentinel-agent.exe", "sentinel-agent-helper.exe"] as const;
const CACHE_MS = 10 * 60_000;
const TAG_PREFIX = "agent-v";

interface GithubAsset {
  name: string;
  url: string;
}
interface GithubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: GithubAsset[];
}

let cache: { at: number; release: AgentRelease | null } | null = null;

export function updatesConfigured(): boolean {
  // The token is optional: a public repository's releases can be read without
  // one (at GitHub's lower anonymous rate limit, which the 10-minute cache
  // stays well under). A private repository needs it.
  return Boolean(env.AGENT_RELEASE_REPO);
}

export function githubHeaders(accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "sentinel-backend",
  };
  if (env.AGENT_RELEASE_TOKEN) headers.Authorization = `Bearer ${env.AGENT_RELEASE_TOKEN}`;
  return headers;
}

async function readAsset(url: string): Promise<string> {
  const res = await fetch(url, { headers: githubHeaders("application/octet-stream"), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return (await res.text()).trim();
}

export function semverParts(version: string): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/// True only when `candidate` is strictly higher than `current`.
export function isNewer(current: string | null, candidate: string): boolean {
  const a = current ? semverParts(current) : null;
  const b = semverParts(candidate);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (b[i] !== a[i]) return b[i] > a[i];
  }
  return false;
}

async function fetchLatest(): Promise<AgentRelease | null> {
  const res = await fetch(`https://api.github.com/repos/${env.AGENT_RELEASE_REPO ?? ""}/releases?per_page=20`, {
    headers: githubHeaders("application/vnd.github+json"),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const releases = (await res.json()) as GithubRelease[];

  let best: { version: string; release: GithubRelease } | null = null;
  for (const release of releases) {
    if (release.draft || release.prerelease || !release.tag_name.startsWith(TAG_PREFIX)) continue;
    const version = release.tag_name.slice(TAG_PREFIX.length);
    if (!semverParts(version)) continue;
    if (!best || isNewer(best.version, version)) best = { version, release };
  }
  if (!best) return null;

  const byName = new Map(best.release.assets.map((a) => [a.name, a.url]));
  const manifestUrl = byName.get("update-manifest.json");
  const signatureUrl = byName.get("update-manifest.sig");
  // A release built without the signing key has no manifest: not installable.
  if (!manifestUrl || !signatureUrl) return null;
  const assets: Record<string, string> = {};
  for (const name of UPDATE_FILES) {
    const url = byName.get(name);
    if (!url) return null;
    assets[name] = url;
  }
  const [manifest, signature] = await Promise.all([readAsset(manifestUrl), readAsset(signatureUrl)]);
  return { version: best.version, manifest, signature, assets };
}

export const releaseSource = {
  /// Null when updates are not configured, there is no signed release, or
  /// GitHub can't be reached (logged, not thrown: it must not break the
  /// device page).
  async latest(now = Date.now()): Promise<AgentRelease | null> {
    if (!updatesConfigured()) return null;
    if (cache && now - cache.at < CACHE_MS) return cache.release;
    try {
      const release = await fetchLatest();
      cache = { at: now, release };
      return release;
    } catch (err) {
      logger.warn(`Could not read the agent releases: ${err instanceof Error ? err.message : String(err)}`);
      return cache?.release ?? null;
    }
  },

  clearCache(): void {
    cache = null;
  },
};
