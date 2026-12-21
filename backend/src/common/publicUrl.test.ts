import { describe, expect, it } from "vitest";
import { assertPublicHttpsUrl, isPublicAddress } from "./publicUrl";

describe("isPublicAddress", () => {
  it("accepts ordinary public addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) expect(isPublicAddress(ip)).toBe(true);
  });

  it("refuses this machine, private networks, link-local and cloud metadata", () => {
    for (const ip of [
      "127.0.0.1",
      "0.0.0.0",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });

  it("sees through IPv4 written inside IPv6", () => {
    expect(isPublicAddress("::ffff:127.0.0.1")).toBe(false);
    expect(isPublicAddress("::ffff:7f00:1")).toBe(false);
    expect(isPublicAddress("::ffff:a00:1")).toBe(false);
    expect(isPublicAddress("::ffff:808:808")).toBe(true);
    expect(isPublicAddress("64:ff9b::7f00:1")).toBe(false);
  });

  it("refuses anything that is not an address", () => {
    expect(isPublicAddress("example.com")).toBe(false);
    expect(isPublicAddress("")).toBe(false);
  });

  it("does not treat neighbours of a private range as private", () => {
    expect(isPublicAddress("172.15.0.1")).toBe(true);
    expect(isPublicAddress("172.32.0.1")).toBe(true);
    expect(isPublicAddress("11.0.0.1")).toBe(true);
  });
});

describe("assertPublicHttpsUrl", () => {
  const resolvesTo = (...addresses: string[]) => () => Promise.resolve(addresses);

  it("accepts an https address whose name resolves to public addresses", async () => {
    const url = await assertPublicHttpsUrl("https://discord.com/api/webhooks/1/abc", resolvesTo("162.159.128.233"));
    expect(url.hostname).toBe("discord.com");
  });

  it("refuses plain http, embedded logins and other ports", async () => {
    await expect(assertPublicHttpsUrl("http://example.com/x", resolvesTo("8.8.8.8"))).rejects.toThrow(/https/);
    await expect(assertPublicHttpsUrl("https://user:pw@example.com/x", resolvesTo("8.8.8.8"))).rejects.toThrow(/username/);
    await expect(assertPublicHttpsUrl("https://example.com:8443/x", resolvesTo("8.8.8.8"))).rejects.toThrow(/port/);
    await expect(assertPublicHttpsUrl("not a url")).rejects.toThrow(/valid URL/);
  });

  it("refuses a name that resolves to a private address, even if another is public", async () => {
    await expect(assertPublicHttpsUrl("https://evil.example/x", resolvesTo("10.0.0.5"))).rejects.toThrow(/private/);
    await expect(assertPublicHttpsUrl("https://evil.example/x", resolvesTo("8.8.8.8", "127.0.0.1"))).rejects.toThrow(/private/);
  });

  it("refuses private IP literals without a lookup, in every spelling the parser normalises", async () => {
    const neverCalled = () => Promise.reject(new Error("should not look up"));
    for (const raw of [
      "https://127.0.0.1/x",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/x",
      "https://[::ffff:127.0.0.1]/x",
      "https://2130706433/x", // 127.0.0.1 as one number: the URL parser rewrites it
      "https://0x7f.1/x",
    ]) {
      await expect(assertPublicHttpsUrl(raw, neverCalled), raw).rejects.toThrow(/private/);
    }
  });

  it("refuses a name that does not resolve", async () => {
    await expect(assertPublicHttpsUrl("https://nope.example/x", () => Promise.reject(new Error("ENOTFOUND")))).rejects.toThrow(/could not be found/);
    await expect(assertPublicHttpsUrl("https://nope.example/x", resolvesTo())).rejects.toThrow(/private/);
  });
});
