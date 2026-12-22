/// Quiet hours: a daily window, in the person's own time zone, during which
/// email alerts are held back. The window may run past midnight (22:00 to
/// 07:00). Start equal to end means no quiet hours.

export interface QuietWindow {
  startMinute: number;
  endMinute: number;
  timezone: string;
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function minuteOfDay(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return (hour % 24) * 60 + minute;
}

export function inQuietHours(window: QuietWindow | null, at: Date): boolean {
  if (!window || window.startMinute === window.endMinute || !isValidTimezone(window.timezone)) return false;
  const now = minuteOfDay(at, window.timezone);
  return window.startMinute < window.endMinute
    ? now >= window.startMinute && now < window.endMinute
    : now >= window.startMinute || now < window.endMinute;
}
