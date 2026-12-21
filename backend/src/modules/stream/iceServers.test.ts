import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env", () => ({ env: { NODE_ENV: "test" } }));

const DIRECT = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
const RELAY = { iceServers: [{ urls: ["stun:s"] }, { urls: ["turn:t"], username: "u", credential: "c" }] };

const fetchMock = vi.fn();

/// A fresh copy of the module (it remembers credentials), with or without
/// the relay configured.
async function load(configured: boolean) {
  vi.resetModules();
  const { env } = await import("../../config/env");
  Object.assign(env, {
    CLOUDFLARE_TURN_KEY_ID: configured ? "key" : undefined,
    CLOUDFLARE_TURN_API_TOKEN: configured ? "secret" : undefined,
  });
  return (await import("./iceServers")).iceServers;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("iceServers", () => {
  it("works without a relay, asking Cloudflare for nothing", async () => {
    const iceServers = await load(false);
    expect(await iceServers()).toEqual(DIRECT);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gets relay credentials once and reuses them", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(RELAY), { status: 201 }));
    const iceServers = await load(true);

    expect(await iceServers()).toEqual(RELAY.iceServers);
    expect(await iceServers()).toEqual(RELAY.iceServers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers");
    expect(init.headers.Authorization).toBe("Bearer secret");
  });

  it("still allows direct connections when Cloudflare refuses or is down, and tries again next time", async () => {
    const iceServers = await load(true);
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 401 }));
    expect(await iceServers()).toEqual(DIRECT);
    fetchMock.mockRejectedValueOnce(new Error("unreachable"));
    expect(await iceServers()).toEqual(DIRECT);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(RELAY), { status: 201 }));
    expect(await iceServers()).toEqual(RELAY.iceServers);
  });
});
