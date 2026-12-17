import { afterEach, describe, expect, it } from "vitest";
import { backlogAgeLabel, closedRowTime, compactAgeLabel, closedTimeLabel, commentTimeLabel, RECENT_COMMENT_MS, RECENT_CLOSURE_MS } from "../src/lib/time";
import { compactDurationLabel, durationLabel } from "../src/lib/model";
import { setLanguage } from "../src/lib/i18n";
const stamp = "2026-10-15T10:00:00Z",
  closed = Date.parse(stamp);
afterEach(() => setLanguage("auto"));
describe("compact backlog age (#516)", () => {
  const second = 1000, minute = 60 * second, hour = 60 * minute, day = 24 * hour;
  const cases: [number, string, string][] = [
    [0, "0 s", "0 s"], [45 * second, "45 s", "45 s"], [59 * second, "59 s", "59 s"],
    [minute, "1 min", "1 min"], [59 * minute, "59 min", "59 min"],
    [hour, "1 h", "1 h"], [23 * hour, "23 h", "23 h"],
    [day, "1 d", "1 d"], [29 * day, "29 d", "29 d"],
    [30 * day, "1 mån", "1 mo"], [364 * day, "12 mån", "12 mo"],
    [365 * day, "1 år", "1 y"], [12 * 365 * day, "12 år", "12 y"],
  ];
  it("writes elapsed age from seconds to years without a minus sign in Swedish and English", () => {
    for (const [elapsed, sv, en] of cases) {
      setLanguage("sv");
      expect(compactAgeLabel(stamp, closed + elapsed)).toBe(sv);
      setLanguage("en");
      expect(compactAgeLabel(stamp, closed + elapsed)).toBe(en);
      expect(`${sv} ${en}`).not.toMatch(/[-−]/u);
    }
  });
  it("treats a future creation time as 0 s and invalid dates as unknown", () => {
    setLanguage("sv");
    expect(compactAgeLabel(stamp, closed - 5 * minute)).toBe("0 s");
    expect(compactAgeLabel("bad", closed)).toBe("Okänd ålder");
    setLanguage("en");
    expect(compactAgeLabel("", closed)).toBe("Unknown age");
    expect(compactAgeLabel(stamp, Number.NaN)).toBe("Unknown age");
  });
});
describe("backlog age", () => {
  it("counts creation age across short and long periods in both languages", () => {
    setLanguage("sv");
    expect(backlogAgeLabel(stamp, closed + 5000, "sv-SE")).toBe("Skapad för 5 sekunder sedan");
    expect(backlogAgeLabel(stamp, closed + 86400000, "sv-SE")).toBe("Skapad för 1 dag sedan");
    setLanguage("en");
    expect(backlogAgeLabel(stamp, closed + 2 * 365 * 86400000, "en-GB")).toBe("Created 2 years ago");
    expect(backlogAgeLabel(stamp, closed + 90 * 86400000, "en-GB")).toBe("Created 3 months ago");
  });
  it("handles missing, invalid and future dates without inventing a negative age", () => {
    setLanguage("en");
    expect(backlogAgeLabel("", closed, "en-GB")).toBe("Unknown age");
    expect(backlogAgeLabel("bad", closed, "en-GB")).toBe("Unknown age");
    expect(backlogAgeLabel(stamp, closed - 1000, "en-GB")).toMatch(/^Created \d/);
  });
});
describe("live closure timestamp", () => {
  it("counts seconds and minutes in Swedish", () => {
    setLanguage("sv");
    expect(closedTimeLabel(stamp, closed + 5000, "sv-SE")).toBe(
      "5 sekunder sedan",
    );
    expect(closedTimeLabel(stamp, closed + 1000, "sv-SE")).toBe(
      "1 sekund sedan",
    );
    expect(closedTimeLabel(stamp, closed + 90000, "sv-SE")).toBe("1 min sedan");
    expect(closedTimeLabel(stamp, closed + 5400000, "sv-SE")).toBe(
      "1h 30 min sedan",
    );
  });
  it("switches to exact date and time at the six hour boundary", () => {
    setLanguage("sv");
    expect(
      closedTimeLabel(stamp, closed + RECENT_CLOSURE_MS - 1, "sv-SE"),
    ).toBe("5h 59 min sedan");
    expect(closedTimeLabel(stamp, closed + RECENT_CLOSURE_MS, "sv-SE")).toMatch(
      /^Stängd .*\d{2}:\d{2}$/,
    );
  });
  it("localizes and handles future/invalid timestamps without negative durations", () => {
    setLanguage("en");
    expect(closedTimeLabel(stamp, closed + 5000, "en-GB")).toBe(
      "5 seconds ago",
    );
    expect(closedTimeLabel(stamp, closed - 1000, "en-GB")).toMatch(/^Closed /);
    expect(closedTimeLabel("bad", closed, "en-GB")).toBe(
      "Unknown closure time",
    );
  });
});

describe("closed time in list rows (#502)", () => {
  const late = "2026-12-16T08:04:00Z", day = 86400000;
  it("drops the Stängd/Closed prefix and splits day and clock in both languages", () => {
    for (const [language, locale, prefix] of [["sv", "sv-SE", "Stängd "], ["en", "en-GB", "Closed "]] as const) {
      setLanguage(language);
      const row = closedRowTime(late, Date.parse(late) + 3 * day, locale);
      const full = closedTimeLabel(late, Date.parse(late) + 3 * day, locale);
      expect(full.startsWith(prefix)).toBe(true);
      expect(row.date + row.separator + row.time).toBe(full.slice(prefix.length));
      expect(row.date).toMatch(/^1[67] [A-Za-z]{3}/);
      expect(row.date).not.toMatch(/[\s,]$/);
      expect(row.time).toMatch(/^\d{2}[:.]\d{2}$/);
    }
  });
  it("keeps recent and invalid closures as one label", () => {
    setLanguage("en");
    expect(closedRowTime(stamp, closed + 90000, "en-GB")).toEqual({ date: "1 min ago", separator: "", time: "", compact: "1 min" });
    expect(closedRowTime("bad", closed, "en-GB")).toEqual({ date: "Unknown closure time", separator: "", time: "", compact: "" });
  });
  it("gives recent closures a compact phone form in both languages (#504)", () => {
    const cases: [number, string, string, string][] = [
      [45000, "45 s", "45 sekunder sedan", "45 seconds ago"],
      [12 * 60000, "12 min", "12 min sedan", "12 min ago"],
      [60 * 60000, "1h", "1h sedan", "1h ago"],
      [65 * 60000, "1h 5m", "1h 5 min sedan", "1h 5 min ago"],
      [4 * 60 * 60000, "4h", "4h sedan", "4h ago"],
      [RECENT_CLOSURE_MS - 60000, "5h 59m", "5h 59 min sedan", "5h 59 min ago"],
    ];
    for (const [elapsed, compact, sv, en] of cases) {
      setLanguage("sv");
      expect(closedRowTime(stamp, closed + elapsed, "sv-SE")).toEqual({ date: sv, separator: "", time: "", compact });
      setLanguage("en");
      expect(closedRowTime(stamp, closed + elapsed, "en-GB")).toEqual({ date: en, separator: "", time: "", compact });
    }
    expect(closedRowTime(stamp, closed + RECENT_CLOSURE_MS, "en-GB").compact).toBe("");
  });
});

describe("comment timestamps", () => {
  it("uses compact relative minutes, hours and days before switching to exact time at seven days", () => {
    setLanguage("sv");
    expect(commentTimeLabel(stamp, closed + 59000, "sv-SE")).toBe("Just nu");
    expect(commentTimeLabel(stamp, closed + 60000, "sv-SE")).toMatch(/1 min/);
    expect(commentTimeLabel(stamp, closed + 120000, "sv-SE")).toMatch(/2 min/);
    expect(commentTimeLabel(stamp, closed + 3600000, "sv-SE")).toMatch(/1 tim/);
    expect(commentTimeLabel(stamp, closed + 86400000, "sv-SE")).toMatch(/1 d/);
    expect(commentTimeLabel(stamp, closed + RECENT_COMMENT_MS - 1, "sv-SE")).toMatch(/6\s+d/);
    expect(commentTimeLabel(stamp, closed + RECENT_COMMENT_MS, "sv-SE")).toBe(new Date(stamp).toLocaleString("sv-SE"));
  });
  it("localizes and handles future, invalid and unknown clock values safely", () => {
    setLanguage("en");
    expect(commentTimeLabel(stamp, closed, "en-GB")).toBe("Just now");
    expect(commentTimeLabel(stamp, closed + 120000, "en-GB")).toMatch(/^2\s+min\.? ago$/);
    expect(commentTimeLabel(stamp, closed - 1, "en-GB")).toBe(new Date(stamp).toLocaleString("en-GB"));
    expect(commentTimeLabel(stamp, NaN, "en-GB")).toBe(new Date(stamp).toLocaleString("en-GB"));
    expect(commentTimeLabel("invalid", closed, "en-GB")).toBe("Unknown time");
  });
});

describe("compactDurationLabel (#506)", () => {
  const minute = 60_000, hour = 60 * minute, day = 24 * hour;
  it("keeps the already compact elapsed labels under a day", () => {
    for (const ms of [0, 34_000, 12 * minute + 34_000, hour + 10 * minute, 23 * hour + 59 * minute])
      expect(compactDurationLabel(ms)).toBe(durationLabel(ms));
    expect(compactDurationLabel(hour + 10 * minute + 5_000)).toBe("1h 10m");
  });
  it("drops the minutes once the elapsed time spans days", () => {
    expect(durationLabel(2 * day + 3 * hour + 4 * minute)).toBe("2d 3h 4m");
    expect(compactDurationLabel(2 * day + 3 * hour + 4 * minute)).toBe("2d 3h");
    expect(compactDurationLabel(day)).toBe("1d");
    expect(compactDurationLabel(day + 5 * minute)).toBe("1d");
  });
  it("drops a trailing zero component but keeps zeros in the middle (#518)", () => {
    expect(durationLabel(hour)).toBe("1h");
    expect(durationLabel(4 * hour)).toBe("4h");
    expect(durationLabel(hour + 5 * minute)).toBe("1h 5m");
    expect(durationLabel(hour + 30_000)).toBe("1h");
    expect(durationLabel(5 * minute)).toBe("5m");
    expect(durationLabel(5 * minute + 7_000)).toBe("5m 7s");
    expect(durationLabel(2 * day)).toBe("2d");
    expect(durationLabel(2 * day + 3 * hour)).toBe("2d 3h");
    expect(durationLabel(2 * day + 5 * minute)).toBe("2d 0h 5m");
    expect(durationLabel(34_000)).toBe("0m 34s");
    expect(durationLabel(0)).toBe("0m 0s");
    expect(compactDurationLabel(2 * day + 3 * hour)).toBe("2d 3h");
    expect(compactDurationLabel(hour)).toBe("1h");
  });
  it("clamps negative and partial values like durationLabel", () => {
    expect(compactDurationLabel(-5_000)).toBe("0m 0s");
    expect(compactDurationLabel(999)).toBe("0m 0s");
  });
});
