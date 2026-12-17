import { describe, expect, it } from "vitest";
import {
  buildRecord, compareRecords, formatComparison, formatRecord, lastRecord, replayRepository, score, segments,
  type HistoryRecord, type Observation, type RepositoryReplay,
} from "../src/lib/estimate-audit";
import type { Issue } from "../src/lib/model";

const min = 60_000, hour = 3_600_000, day = 86_400_000;
const t0 = Date.parse("2026-11-01T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
let id = 0;
/** Closed issue worked from `start` for `duration`; `sp` sets an explicit point label. */
function closed(start: number, duration: number, extra: Partial<Issue> & { sp?: number } = {}): Issue {
  id++;
  const { sp, ...rest } = extra;
  return {
    id, number: id, title: `secret title ${id}`, body: "secret body", html_url: "", state: "closed",
    created_at: iso(start - hour), updated_at: iso(start + duration), closed_at: iso(start + duration),
    workStartedAt: iso(start), labels: sp ? [{ name: `sp ${sp}`, color: "" }] : [], assignees: [], ...rest,
  };
}

describe("replay with the app's forecast", () => {
  it("forecasts each issue from closures before its work start only", () => {
    const history = [closed(t0, 10 * min, { sp: 1 }), closed(t0 + hour, 20 * min, { sp: 1 }), closed(t0 + 2 * hour, 30 * min, { sp: 1 })];
    // Starts before the third closure ends, so only two closures are known: no basis yet.
    const early = closed(t0 + 2 * hour + 10 * min, hour, { sp: 1 });
    const target = closed(t0 + 5 * hour, 90 * min, { sp: 4 });
    const replay = replayRepository([...history, early, target], { now: t0 + 30 * day });
    expect(replay.knownStart).toBe(5);
    // `early` closed at +3h10m, before the target's start at +5h, so four rates are known:
    // median(10, 20, 30, 60) = 25 min per point × √4 for 4 points (#510). The target's own 90 min never calibrates it.
    expect(replay.observations).toEqual([{ closedMs: t0 + 5 * hour + 90 * min, actualMs: 90 * min, estimatedMs: 2 * 25 * min }]);
  });

  it("skips coordination issues, unknown starts and pull requests, and deducts integration waits", () => {
    const base = [closed(t0, 10 * min), closed(t0 + hour, 10 * min), closed(t0 + 2 * hour, 10 * min)];
    const coordination = closed(t0 + 3 * hour, hour, { labels: [{ name: "orkester", color: "" }] });
    const unknown = closed(t0 + 3 * hour, hour, { workStartedAt: undefined });
    const pr = { ...closed(t0 + 3 * hour, hour), pull_request: {} };
    const waited = closed(t0 + 4 * hour, hour, { waitMs: 30 * min });
    const replay = replayRepository([...base, coordination, unknown, pr, waited], { now: t0 + day });
    expect(replay.closed).toBe(5);
    expect(replay.knownStart).toBe(4);
    expect(replay.observations).toHaveLength(1);
    expect(replay.observations[0]!.actualMs).toBe(30 * min);
  });

  it("mirrors the board's 30-day window by default, without the 90-day fallback (#521)", () => {
    const old = [closed(t0, 10 * min, { sp: 1 }), closed(t0 + hour, 10 * min, { sp: 1 }), closed(t0 + 2 * hour, 10 * min, { sp: 1 })];
    const target = closed(t0 + 60 * day, 10 * min, { sp: 1 });
    expect(replayRepository([...old, target], { now: t0 + 90 * day }).observations).toHaveLength(0);
    expect(replayRepository([...old, target], { now: t0 + 90 * day, window: "board" }).observations).toHaveLength(0);
    // Within 30 days the board forecasts as before.
    const recent = closed(t0 + 20 * day, 10 * min, { sp: 1 });
    expect(replayRepository([...old, recent], { now: t0 + 90 * day }).observations[0]!.estimatedMs).toBe(10 * min);
  });

  it("uses the adaptive 90-day window in the statistics variant when the last 30 days are sparse", () => {
    const old = [closed(t0, 10 * min, { sp: 1 }), closed(t0 + hour, 10 * min, { sp: 1 }), closed(t0 + 2 * hour, 10 * min, { sp: 1 })];
    const target = closed(t0 + 60 * day, 10 * min, { sp: 1 });
    expect(replayRepository([...old, target], { now: t0 + 90 * day, window: "statistics" }).observations[0]!.estimatedMs).toBe(10 * min);
    const tooOld = closed(t0 + 100 * day, 10 * min, { sp: 1 });
    expect(replayRepository([...old, tooOld], { now: t0 + 120 * day, window: "statistics" }).observations).toHaveLength(0);
  });

  it("sizes a parent by its sub-issues as of its work start and measures the group", () => {
    const base = [closed(t0, 10 * min, { sp: 1 }), closed(t0 + hour, 10 * min, { sp: 1 }), closed(t0 + 2 * hour, 10 * min, { sp: 1 })];
    const start = t0 + 3 * hour;
    const parent = closed(start, 3 * hour, { sp: 1 });
    const a = closed(start + 10 * min, 20 * min, { sp: 2, created_at: iso(start - min) });
    const b = closed(start + hour, 20 * min, { sp: 2, created_at: iso(start - min) });
    const later = closed(start + 2 * hour, 10 * min, { sp: 5, created_at: iso(start + hour) });
    const replay = replayRepository([...base, parent, a, b, later], { now: t0 + day, children: new Map([[parent.id, [a, b, later]]]) });
    const observation = replay.observations.find(o => o.closedMs === start + 3 * hour)!;
    // Group size = max(own 1, 2 + 2) = 4 points, √4 × 10 min; `later` did not exist at the start.
    expect(observation.estimatedMs).toBe(20 * min);
    // All members known: the sum of their active intervals.
    expect(observation.actualMs).toBe(3 * hour + 20 * min + 20 * min + 10 * min);
  });
});

const obs = (closedMs: number, actual: number, estimated: number): Observation => ({ closedMs, actualMs: actual, estimatedMs: estimated });

describe("aggregation", () => {
  it("scores within factor 2, median multiplicative error and bias", () => {
    const m = score([obs(1, 10, 10), obs(2, 20, 10), obs(3, 40, 10), obs(4, 5, 20)]);
    expect(m.evaluated).toBe(4);
    expect(m.within2).toBe(0.5); // ratios 1, 2 (inclusive), 4, 0.25
    expect(m.medianError).toBeCloseTo(Math.exp(Math.log(2) * 1.5 / 1), 3); // |ln| 0, ln2, 2ln2, 2ln2 → median 1.5 ln2
    expect(m.medianBias).toBe(0.5); // median of 0.25, 1, 2, 4 = 1.5
    expect(score([])).toEqual({ evaluated: 0, within2: null, medianError: null, medianBias: null });
  });

  it("splits the last 30 days and the latest 30 % holdout", () => {
    const now = t0 + 100 * day;
    const list = Array.from({ length: 10 }, (_, i) => obs(now - (10 - i) * 10 * day, 1, 1));
    const parts = segments(list.reverse(), now);
    expect(parts.all.map(o => o.closedMs)).toEqual([...parts.all.map(o => o.closedMs)].sort((a, b) => a - b));
    expect(parts.last30Days).toHaveLength(3);
    expect(parts.holdout).toHaveLength(3);
    expect(parts.holdout[0]!.closedMs).toBe(now - 30 * day);
  });
});

const replay = (observations: Observation[]): RepositoryReplay => ({ issues: observations.length + 1, closed: observations.length, knownStart: observations.length, observations });
const meta = { recordedAt: iso(t0), mainCommit: "a".repeat(40), commit: "a".repeat(40), modelRevision: "b".repeat(40) };

describe("anonymisation", () => {
  it("names public repositories and pools private ones without names", () => {
    const record = buildRecord([
      { name: "acme/public-one", private: false, replay: replay([obs(t0 - day, 10, 10)]) },
      { name: "acme/hidden-alpha", private: true, replay: replay([obs(t0 - day, 10, 10), obs(t0 - 2 * day, 30, 10)]) },
      { name: "acme/hidden-beta", private: true, replay: replay([obs(t0 - 40 * day, 10, 40)]) },
    ], meta);
    const text = JSON.stringify(record) + formatRecord(record) + formatComparison(record, record);
    expect(text).not.toMatch(/hidden|secret/);
    expect(Object.keys(record.repositories)).toEqual(["acme/public-one"]);
    expect(record.private).toMatchObject({ repositories: 2, issues: 5, all: { evaluated: 3 }, last30Days: { evaluated: 2 } });
    // Each private repository contributes its own latest 30 % (from index floor(0.7 n)): 2 → 1, 1 → 1.
    expect(record.private!.holdout.evaluated).toBe(2);
    expect(record.total).toMatchObject({ repositories: 3, all: { evaluated: 4 } });
  });

  it("omits the private row when no private repository was measured", () => {
    expect(buildRecord([{ name: "acme/x", private: false, replay: replay([]) }], meta).private).toBeUndefined();
  });
});

describe("comparison", () => {
  const record = (within2: number, medianError: number, medianBias: number, privateCount = 2): HistoryRecord => {
    const metrics = { evaluated: 10, within2, medianError, medianBias };
    const row = { issues: 1, closed: 1, knownStart: 1, all: metrics, last30Days: metrics, holdout: metrics };
    return { schema: 1, ...meta, repositories: { "acme/x": row }, private: { repositories: privateCount, ...row }, total: { repositories: 3, ...row } };
  };

  it("marks higher hit share, lower error and smaller absolute bias as better", () => {
    const changes = compareRecords(record(0.5, 2, 0.3), record(0.6, 1.8, -0.1));
    expect(changes.filter(c => c.verdict === "better")).toHaveLength(changes.length);
    const worse = compareRecords(record(0.5, 2, 0.1), record(0.4, 2.2, -0.3));
    expect(worse.every(c => c.verdict === "worse")).toBe(true);
    expect(worse.some(c => c.row === "private")).toBe(true);
    // Pooled rows over a different number of repositories are not comparable.
    expect(compareRecords(record(0.5, 2, 0.1), record(0.6, 2, 0.1, 3)).filter(c => c.row === "private").every(c => c.verdict === "n/a")).toBe(true);
  });

  it("treats tiny differences as the same and missing rows as n/a", () => {
    const changes = compareRecords(record(0.5, 2, 0.1), record(0.502, 2.001, -0.101));
    expect(changes.every(c => c.verdict === "same")).toBe(true);
    const next = record(0.5, 2, 0.1);
    next.repositories["acme/new"] = next.repositories["acme/x"]!;
    expect(compareRecords(record(0.5, 2, 0.1), next).filter(c => c.row === "acme/new").every(c => c.verdict === "n/a")).toBe(true);
    expect(formatComparison(record(0.5, 2, 0.1), record(0.6, 2, 0.1))).toMatch(/better acme\/x all within2: 50\.0 % → 60\.0 %/);
    expect(formatComparison(null, next)).toMatch(/No previous/);
  });

  it("reads the last valid history line", () => {
    const a = record(0.1, 2, 0), b = record(0.2, 2, 0);
    expect(lastRecord(`${JSON.stringify(a)}\n${JSON.stringify(b)}\n\nnot json\n`)!.total.all.within2).toBe(0.2);
    expect(lastRecord("")).toBeNull();
  });

  it("compares only lines of the same window; schema 1 lines count as statistics (#521)", () => {
    const legacy = record(0.1, 2, 0);
    const board = { ...record(0.2, 2, 0), schema: 2, estimateWindow: "board" as const };
    const history = `${JSON.stringify(legacy)}\n${JSON.stringify(board)}\n`;
    expect(lastRecord(history, "board")!.total.all.within2).toBe(0.2);
    expect(lastRecord(history, "statistics")!.total.all.within2).toBe(0.1);
    expect(lastRecord(JSON.stringify(legacy), "board")).toBeNull();
    expect(formatComparison(legacy, board)).toMatch(/Not compared: the previous entry replays the statistics window, this one the board window/);
    expect(formatComparison(null, board)).toMatch(/No previous board-window/);
    expect(formatRecord(board)).toMatch(/board window/);
  });
});
