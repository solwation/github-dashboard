import { t } from "./i18n";
export const RECENT_CLOSURE_MS = 6 * 60 * 60 * 1000;
export const RECENT_COMMENT_MS = 7 * 24 * 60 * 60 * 1000;
export function commentTimeLabel(timestamp: string, now: number, locale: string): string {
  const created = Date.parse(timestamp);
  if (!Number.isFinite(created)) return t("Okänd tid");
  const elapsed = now - created;
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= RECENT_COMMENT_MS)
    return new Date(created).toLocaleString(locale);
  if (elapsed < 60000) return t("Just nu");
  const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] = elapsed < 3600000
    ? [Math.floor(elapsed / 60000), "minute"]
    : elapsed < 86400000 ? [Math.floor(elapsed / 3600000), "hour"]
    : [Math.floor(elapsed / 86400000), "day"];
  return new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" }).format(-amount, unit);
}
export function backlogAgeLabel(timestamp: string, now: number, locale: string): string {
  const created = Date.parse(timestamp);
  if (!Number.isFinite(created) || !Number.isFinite(now)) return t("Okänd ålder");
  const elapsed = now - created;
  if (elapsed < 0) return t("Skapad {time}", { time: new Date(created).toLocaleString(locale) });
  const seconds = Math.floor(elapsed / 1000);
  const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] = seconds < 60 ? [seconds, "second"]
    : seconds < 3600 ? [Math.floor(seconds / 60), "minute"]
    : seconds < 86400 ? [Math.floor(seconds / 3600), "hour"]
    : seconds < 30 * 86400 ? [Math.floor(seconds / 86400), "day"]
    : seconds < 365 * 86400 ? [Math.floor(seconds / (30 * 86400)), "month"]
    : [Math.floor(seconds / (365 * 86400)), "year"];
  return t("Skapad {age}", { age: new Intl.RelativeTimeFormat(locale, { numeric: "always" }).format(-amount, unit) });
}
/**
 * #516: the compact backlog age for list rows ("45 s", "12 min", "5 h", "3 d", "4 mån"/"4 mo", "2 år"/"2 y").
 * Intl.RelativeTimeFormat's narrow style writes past time with a minus sign in Swedish ("−1 d"), so the row
 * shows a unit-only elapsed age instead; the accessible name and title say it is the creation age.
 * A creation time slightly in the future (clock skew) counts as 0 s rather than a negative age.
 */
export function compactAgeLabel(timestamp: string, now: number): string {
  const created = Date.parse(timestamp);
  if (!Number.isFinite(created) || !Number.isFinite(now)) return t("Okänd ålder");
  const seconds = Math.max(0, Math.floor((now - created) / 1000));
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  if (seconds < 30 * 86400) return `${Math.floor(seconds / 86400)} d`;
  if (seconds < 365 * 86400) return t("{months} mån", { months: Math.floor(seconds / (30 * 86400)) });
  return t("{years} år", { years: Math.floor(seconds / (365 * 86400)) });
}
export function closedTimeLabel(
  timestamp: string,
  now: number,
  locale: string,
): string {
  const closed = Date.parse(timestamp);
  if (!Number.isFinite(closed)) return t("Okänd stängningstid");
  const elapsed = now - closed;
  if (elapsed >= 0 && elapsed < RECENT_CLOSURE_MS) {
    const seconds = Math.floor(elapsed / 1000);
    if (seconds < 60)
      return seconds === 1
        ? t("1 sekund sedan")
        : t("{seconds} sekunder sedan", { seconds });
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return t("{minutes} min sedan", { minutes });
    // #518: whole hours drop the zero minutes ("1h sedan", not "1h 0 min sedan").
    if (minutes % 60 === 0) return t("{hours}h sedan", { hours: minutes / 60 });
    return t("{hours}h {minutes} min sedan", {
      hours: Math.floor(minutes / 60),
      minutes: minutes % 60,
    });
  }
  return t("Stängd {time}", { time: closedDateFormat(locale).format(closed) });
}
const closedDateFormat = (locale: string) =>
  new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
/**
 * #502: the closed time for list rows, without the "Stängd/Closed" prefix the closed section
 * already states. Recent closures keep their relative label in `date` and an empty `time`; older
 * ones split into the day ("16 Dec"), the separator and the clock ("08:04") so the narrowest phones
 * can drop the clock.
 * #504: recent closures also carry `compact` ("45 s", "12 min", "1h 5m", "1h" on whole hours, #518), the unit-only form phones
 * show in their 72px (44px at ≤360px) time slot; the full relative label stays in `date`.
 */
export function closedRowTime(
  timestamp: string,
  now: number,
  locale: string,
): { date: string; separator: string; time: string; compact: string } {
  const closed = Date.parse(timestamp);
  const elapsed = now - closed;
  if (!Number.isFinite(closed) || (elapsed >= 0 && elapsed < RECENT_CLOSURE_MS))
    return { date: closedTimeLabel(timestamp, now, locale), separator: "", time: "", compact: Number.isFinite(closed) ? compactElapsed(elapsed) : "" };
  const parts = closedDateFormat(locale).formatToParts(closed);
  const hour = parts.findIndex((part) => part.type === "hour");
  const head = parts.slice(0, hour < 0 ? parts.length : hour).map((part) => part.value).join("");
  const date = head.replace(/[\s,]+$/u, "");
  return { date, separator: head.slice(date.length), time: hour < 0 ? "" : parts.slice(hour).map((part) => part.value).join(""), compact: "" };
}
/** #504: SI-style units read the same in Swedish and English, so the compact form needs no translation. */
function compactElapsed(elapsed: number): string {
  const seconds = Math.floor(elapsed / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes / 60}h`;
}
