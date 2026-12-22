import { describe, expect, it } from "vitest";
import { inQuietHours, isValidTimezone, minuteOfDay } from "./quietHours";

const at = (iso: string) => new Date(iso);

describe("quiet hours", () => {
  it("reads the time of day in the person's own zone", () => {
    expect(minuteOfDay(at("2026-12-22T12:00:00Z"), "UTC")).toBe(720);
    expect(minuteOfDay(at("2026-12-22T12:00:00Z"), "Asia/Kolkata")).toBe(17 * 60 + 30);
    expect(minuteOfDay(at("2026-12-22T00:05:00Z"), "UTC")).toBe(5);
  });

  it("covers a window inside one day", () => {
    const w = { startMinute: 9 * 60, endMinute: 17 * 60, timezone: "UTC" };
    expect(inQuietHours(w, at("2026-12-22T09:00:00Z"))).toBe(true);
    expect(inQuietHours(w, at("2026-12-22T16:59:00Z"))).toBe(true);
    expect(inQuietHours(w, at("2026-12-22T17:00:00Z"))).toBe(false);
    expect(inQuietHours(w, at("2026-12-22T08:59:00Z"))).toBe(false);
  });

  it("covers a window that runs past midnight", () => {
    const w = { startMinute: 22 * 60, endMinute: 7 * 60, timezone: "UTC" };
    expect(inQuietHours(w, at("2026-12-22T23:30:00Z"))).toBe(true);
    expect(inQuietHours(w, at("2026-12-23T03:00:00Z"))).toBe(true);
    expect(inQuietHours(w, at("2026-12-23T07:00:00Z"))).toBe(false);
    expect(inQuietHours(w, at("2026-12-22T12:00:00Z"))).toBe(false);
  });

  it("uses the zone: 23:00 in Kolkata is 17:30 UTC", () => {
    const w = { startMinute: 22 * 60, endMinute: 7 * 60, timezone: "Asia/Kolkata" };
    expect(inQuietHours(w, at("2026-12-22T17:30:00Z"))).toBe(true);
    expect(inQuietHours(w, at("2026-12-23T03:00:00Z"))).toBe(false);
  });

  it("is off when unset, empty, or the zone is unknown", () => {
    expect(inQuietHours(null, at("2026-12-22T12:00:00Z"))).toBe(false);
    expect(inQuietHours({ startMinute: 600, endMinute: 600, timezone: "UTC" }, at("2026-12-22T10:00:00Z"))).toBe(false);
    expect(inQuietHours({ startMinute: 0, endMinute: 1439, timezone: "Not/AZone" }, at("2026-12-22T10:00:00Z"))).toBe(false);
    expect(isValidTimezone("Not/AZone")).toBe(false);
    expect(isValidTimezone("Europe/London")).toBe(true);
  });
});
