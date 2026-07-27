const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const RECENT_TIMESTAMP_WINDOW_MS = 7 * DAY_MS;

export function formatTimestamp(
  timestamp: string | undefined,
  locales?: Intl.LocalesArgument,
) {
  if (!timestamp) return undefined;
  const value = new Date(timestamp);
  if (Number.isNaN(value.valueOf())) return timestamp;
  return new Intl.DateTimeFormat(locales, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

export function formatMessageTimestamp(
  timestamp: string,
  now = Date.now(),
  locales?: Intl.LocalesArgument,
) {
  const value = Date.parse(timestamp);
  if (Number.isNaN(value)) return timestamp;
  const difference = value - now;
  const distance = Math.abs(difference);
  if (distance > RECENT_TIMESTAMP_WINDOW_MS) {
    return formatTimestamp(timestamp, locales);
  }

  const relative = new Intl.RelativeTimeFormat(locales, { numeric: "auto" });
  if (distance < MINUTE_MS) return relative.format(0, "second");
  if (distance < HOUR_MS) {
    return relative.format(Math.round(difference / MINUTE_MS), "minute");
  }
  if (distance < DAY_MS) {
    return relative.format(Math.round(difference / HOUR_MS), "hour");
  }
  return relative.format(Math.round(difference / DAY_MS), "day");
}
