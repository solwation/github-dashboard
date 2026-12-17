import { ESTIMATE_WINDOW_DAYS, issueGroupEstimate, MAX_ESTIMATE_WINDOW_DAYS, median, repositoryEstimate, subIssueGroupWork, closedIssueGroupOutcome, type SubIssueWork } from "./estimates";
import { closedWorkMs, isCoordination, isWorkLabel, type Issue, type Rules } from "./model";

/**
 * Estimate accuracy audit (#509): pure replay, aggregation, anonymisation and comparison for
 * `scripts/audit-estimates.mjs`. Nothing here fetches data or prints.
 *
 * Replay: for every closed, non-coordination issue with a known work start, the forecast is what
 * the board's own code (`repositoryEstimate` → `issueGroupEstimate`) would have shown at that work
 * start, from only the issues closed strictly before it. The anomaly filter and the parent group
 * size (#472) are therefore the app's, not a copy. Sizing uses the issues' current title, body and
 * labels, since earlier versions are not available.
 *
 * Window (#521): the default `board` variant mirrors the board, which calibrates from the last 30
 * days only (`adaptiveWindow: false`, #519). The `statistics` variant keeps the adaptive 90-day
 * fallback (#447) that Statistics uses over full closing history. History lines carry the variant
 * (`estimateWindow`); schema 1 lines predate it and measured `statistics`. Lines are only compared
 * with lines of the same variant.
 *
 * Output: only numbers. Observations carry times and durations, never titles, bodies, numbers or
 * events. Public repositories are reported by name; private ones are pooled into one `private` row.
 */

const DAY_MS = 86_400_000;
export const HOLDOUT_SHARE = 0.3;
export const RECENT_DAYS = 30;
export const HISTORY_SCHEMA = 2;

/** Which window setting a replay mirrors: the board's 30 days, or Statistics' adaptive 90-day fallback. */
export type EstimateWindow = "board" | "statistics";
export const ESTIMATE_WINDOWS: readonly EstimateWindow[] = ["board", "statistics"];
/** The variant a history line measured; schema 1 lines predate the field and used the adaptive window. */
export const recordWindow = (record: Pick<HistoryRecord, "estimateWindow">): EstimateWindow => record.estimateWindow ?? "statistics";

export interface Observation {
  closedMs: number;
  actualMs: number;
  estimatedMs: number;
}
export interface Metrics {
  evaluated: number;
  /** Share (0–1) of forecasts within a factor 2 of the actual duration, inclusive. */
  within2: number | null;
  /** exp(median |ln(actual ÷ estimated)|): 1 is perfect, 2 means typically off by a factor 2. */
  medianError: number | null;
  /** median(actual ÷ estimated) − 1: positive means work took longer than forecast. */
  medianBias: number | null;
}
export interface Segments { all: Metrics; last30Days: Metrics; holdout: Metrics }
export interface RepositorySummary extends Segments {
  /** Issues read, closed non-coordination issues and those with a known work start. */
  issues: number;
  closed: number;
  knownStart: number;
}
export interface PrivateSummary extends RepositorySummary { repositories: number }
export interface HistoryRecord {
  schema: number;
  recordedAt: string;
  /** The main commit the measured checkout is based on, and the checkout's own commit. */
  mainCommit: string | null;
  commit: string | null;
  /** Last commit touching the forecast model files, and whether the checkout changes them. */
  modelRevision: string | null;
  modelDirty?: boolean;
  /** Window setting replayed (#521); absent in schema 1 lines, which measured `statistics`. */
  estimateWindow?: EstimateWindow;
  /** Git revision whose point scorer replaced the current one (ESTIMATE_AUDIT_BASELINE_REF). */
  baselineRef?: string;
  /** Public repositories by full name. */
  repositories: Record<string, RepositorySummary>;
  /** All private repositories pooled, without names; absent when none was measured. */
  private?: PrivateSummary;
  /** Every measured repository pooled. */
  total: RepositorySummary & { repositories: number };
}
export interface RepositoryReplay {
  issues: number;
  closed: number;
  knownStart: number;
  /** Oldest closure first. */
  observations: Observation[];
}

const time = (value: string | null | undefined) => (value ? Date.parse(value) : NaN);

/** A sub-issue as the board would have seen it at `at`: not yet created, closed, or still open. */
function childAt(child: Issue, at: number, rules: Rules): Issue | null {
  if (time(child.created_at) > at) return null;
  const closed = time(child.closed_at);
  if (child.state === "closed" && closed <= at) return child;
  return { ...child, state: "open", closed_at: null, workStartedAt: undefined, waitMs: undefined,
    labels: child.labels.filter(label => !isWorkLabel(label.name, rules)) };
}

/**
 * Replays one repository. `children` maps a parent id to its direct sub-issues in the same
 * repository (cross-repository sub-issues are not read). `now` bounds actual group durations.
 */
export function replayRepository(issues: Issue[], options: { children?: ReadonlyMap<number, readonly Issue[]>; rules?: Rules; now?: number; window?: EstimateWindow } = {}): RepositoryReplay {
  const { children, rules = {}, now = Date.now(), window = "board" } = options;
  const adaptiveWindow = window === "statistics";
  const widestDays = adaptiveWindow ? MAX_ESTIMATE_WINDOW_DAYS : ESTIMATE_WINDOW_DAYS;
  const closed = issues.filter(issue => !issue.pull_request && issue.state === "closed" && !isCoordination(issue));
  const known = closed.filter(issue => Number.isFinite(closedWorkMs(issue)))
    .sort((a, b) => time(a.closed_at) - time(b.closed_at) || a.id - b.id);
  const closedTimes = known.map(issue => time(issue.closed_at));
  const observations: Observation[] = [];
  for (const target of known) {
    const start = time(target.workStartedAt ?? target.startedAt);
    // Only issues closed strictly before the work start, within the widest window the model may use.
    let to = 0;
    while (to < known.length && closedTimes[to]! < start) to++;
    let from = 0;
    while (from < to && closedTimes[from]! < start - widestDays * DAY_MS) from++;
    const basis = repositoryEstimate(known.slice(from, to), start, { rules, adaptiveWindow }).basis;
    if (basis.msPerPoint === null) continue;
    const kids = children?.get(target.id) ?? [];
    let group = null;
    if (kids.length) {
      const atStart = new Map<number, SubIssueWork[]>([[target.id, kids.flatMap(child => {
        const issue = childAt(child, start, rules);
        return issue ? [{ issue, rules }] : [];
      })]]);
      group = subIssueGroupWork(target, new Map(), start, rules, basis.windowDays, atStart);
    }
    const forecast = issueGroupEstimate(target, basis.msPerPoint, start, false, group, rules);
    if (!forecast || !(forecast.totalMs > 0)) continue;
    const grouped = kids.length ? closedIssueGroupOutcome(target, [...kids], [], now) : null;
    const actualMs = grouped?.actualMs ?? closedWorkMs(target);
    if (!(actualMs > 0)) continue;
    observations.push({ closedMs: time(target.closed_at), actualMs, estimatedMs: forecast.totalMs });
  }
  return { issues: issues.length, closed: closed.length, knownStart: known.length, observations };
}

const round = (value: number, digits = 3) => Number(value.toFixed(digits));

export function score(observations: readonly Observation[]): Metrics {
  if (!observations.length) return { evaluated: 0, within2: null, medianError: null, medianBias: null };
  const ratios = observations.map(o => o.actualMs / o.estimatedMs);
  return {
    evaluated: observations.length,
    within2: round(ratios.filter(r => r >= 0.5 && r <= 2).length / ratios.length),
    medianError: round(Math.exp(median(ratios.map(r => Math.abs(Math.log(r))))!)),
    medianBias: round(median(ratios)! - 1),
  };
}

/** The observation sets behind each segment, oldest closure first. */
export function segments(observations: readonly Observation[], recordedMs: number) {
  const sorted = [...observations].sort((a, b) => a.closedMs - b.closedMs);
  return {
    all: sorted,
    last30Days: sorted.filter(o => o.closedMs >= recordedMs - RECENT_DAYS * DAY_MS && o.closedMs <= recordedMs),
    holdout: sorted.slice(Math.floor(sorted.length * (1 - HOLDOUT_SHARE))),
  };
}

function summarize(replays: readonly RepositoryReplay[], recordedMs: number): RepositorySummary {
  // Pooled rows join each repository's own segments, so a holdout stays each repository's latest 30 %.
  const parts = replays.map(replay => segments(replay.observations, recordedMs));
  return {
    issues: replays.reduce((sum, r) => sum + r.issues, 0),
    closed: replays.reduce((sum, r) => sum + r.closed, 0),
    knownStart: replays.reduce((sum, r) => sum + r.knownStart, 0),
    all: score(parts.flatMap(p => p.all)),
    last30Days: score(parts.flatMap(p => p.last30Days)),
    holdout: score(parts.flatMap(p => p.holdout)),
  };
}

export interface MeasuredRepository { name: string; private: boolean; replay: RepositoryReplay }

/** Builds one history line. Private repository names never enter the record. */
export function buildRecord(measured: readonly MeasuredRepository[], meta: Omit<HistoryRecord, "schema" | "repositories" | "private" | "total">): HistoryRecord {
  const recordedMs = Date.parse(meta.recordedAt);
  const publicRepos = measured.filter(r => !r.private).sort((a, b) => a.name.localeCompare(b.name));
  const privateRepos = measured.filter(r => r.private);
  const record: HistoryRecord = { schema: HISTORY_SCHEMA, ...meta, repositories: {}, total: { repositories: measured.length, ...summarize(measured.map(r => r.replay), recordedMs) } };
  for (const repo of publicRepos) record.repositories[repo.name] = summarize([repo.replay], recordedMs);
  if (privateRepos.length) record.private = { repositories: privateRepos.length, ...summarize(privateRepos.map(r => r.replay), recordedMs) };
  return record;
}

/** Rows of a record in display order: public repositories, the private pool, then the total. */
export function recordRows(record: HistoryRecord): [string, RepositorySummary][] {
  return [
    ...Object.entries(record.repositories),
    ...(record.private ? [[`private (${record.private.repositories} repositories)`, record.private] as [string, RepositorySummary]] : []),
    [`total (${record.total.repositories} repositories)`, record.total],
  ];
}

const rowKey = (label: string) => label.replace(/ \(\d+ repositories\)$/, "");
export const SEGMENTS = ["all", "last30Days", "holdout"] as const;
export const METRICS = ["within2", "medianError", "medianBias"] as const;
export type Verdict = "better" | "worse" | "same" | "n/a";
export interface Change { row: string; segment: typeof SEGMENTS[number]; metric: typeof METRICS[number]; before: number | null; after: number | null; verdict: Verdict }

/** Differences within these tolerances count as unchanged. */
const TOLERANCE = { within2: 0.005, medianError: 0.005, medianBias: 0.005 };

/** Per row, segment and metric: whether `next` is better, worse or the same as `previous`. */
export function compareRecords(previous: HistoryRecord, next: HistoryRecord): Change[] {
  const before = new Map(recordRows(previous).map(([label, row]) => [rowKey(label), { label, row }]));
  const changes: Change[] = [];
  for (const [label, row] of recordRows(next)) {
    // Pooled rows (private, total) only compare when they pool the same number of repositories.
    const match = before.get(rowKey(label)), old = match && match.label === label ? match.row : undefined;
    for (const segment of SEGMENTS) for (const metric of METRICS) {
      const a = old ? old[segment][metric] : null, b = row[segment][metric];
      let verdict: Verdict = "n/a";
      if (a !== null && b !== null) {
        // Higher hit share is better; lower error and smaller absolute bias are better.
        const gain = metric === "within2" ? b - a : metric === "medianError" ? a - b : Math.abs(a) - Math.abs(b);
        verdict = Math.abs(gain) < TOLERANCE[metric] ? "same" : gain > 0 ? "better" : "worse";
      }
      changes.push({ row: rowKey(label), segment, metric, before: a, after: b, verdict });
    }
  }
  return changes;
}

const percent = (value: number | null) => value === null ? "–" : `${(value * 100).toFixed(1)} %`;
const signed = (value: number | null) => value === null ? "–" : `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)} %`;
const factor = (value: number | null) => value === null ? "–" : `×${value.toFixed(2)}`;
const show = (metric: typeof METRICS[number], value: number | null) => metric === "within2" ? percent(value) : metric === "medianError" ? factor(value) : signed(value);

/** Plain-text summary table of a record. */
export function formatRecord(record: HistoryRecord): string {
  const lines = [`Estimate accuracy ${record.recordedAt} (main ${record.mainCommit?.slice(0, 7) ?? "?"}, model ${record.modelRevision?.slice(0, 7) ?? "?"}${record.modelDirty ? "+changes" : ""}, ${recordWindow(record)} window${record.baselineRef ? `, points from ${record.baselineRef}` : ""})`,
    "row | segment | evaluated | within ×2 | median error | median bias"];
  for (const [label, row] of recordRows(record)) for (const segment of SEGMENTS) {
    const m = row[segment];
    lines.push(`${label} | ${segment} | ${m.evaluated} | ${percent(m.within2)} | ${factor(m.medianError)} | ${signed(m.medianBias)}`);
  }
  return lines.join("\n");
}

/** Plain-text comparison with the previous record; unchanged metrics are summarised by count. */
export function formatComparison(previous: HistoryRecord | null, next: HistoryRecord): string {
  if (!previous) return `No previous ${recordWindow(next)}-window history entry to compare with.`;
  // Like with like only (#521): a board replay is never judged against a Statistics replay.
  if (recordWindow(previous) !== recordWindow(next)) return `Not compared: the previous entry replays the ${recordWindow(previous)} window, this one the ${recordWindow(next)} window.`;
  const changes = compareRecords(previous, next);
  const lines = [`Compared with ${previous.recordedAt} (main ${previous.mainCommit?.slice(0, 7) ?? "?"}, model ${previous.modelRevision?.slice(0, 7) ?? "?"}):`];
  for (const verdict of ["better", "worse"] as const) {
    for (const c of changes.filter(change => change.verdict === verdict)) {
      lines.push(`${verdict.padEnd(6)} ${c.row} ${c.segment} ${c.metric}: ${show(c.metric, c.before)} → ${show(c.metric, c.after)}`);
    }
  }
  const counts = (["better", "worse", "same", "n/a"] as const).map(v => `${changes.filter(c => c.verdict === v).length} ${v}`);
  lines.push(`Summary: ${counts.join(", ")}. Data also changes between runs; compare evaluated counts.`);
  return lines.join("\n");
}

/** The last parseable record of a JSON Lines history, or null; with `window`, the last of that variant. */
export function lastRecord(history: string, window?: EstimateWindow): HistoryRecord | null {
  const lines = history.split(/\r?\n/).filter(line => line.trim());
  for (let index = lines.length - 1; index >= 0; index--) {
    try {
      const value = JSON.parse(lines[index]!) as HistoryRecord;
      if (value && typeof value === "object" && value.total && (!window || recordWindow(value) === window)) return value;
    } catch { /* skip a damaged line */ }
  }
  return null;
}
