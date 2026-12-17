import { t } from "./i18n";
import { addStoryPoints, approximatePoints, groupStoryPoints, storyPoints, type StoryPoints } from "./story-points";
import { activeWorkMs, activeWorkStart, awaitsIntegration, closedWorkMs, column, type Issue, type Rules } from "./model";

/**
 * Pure time estimates for the board (#138). Nothing here fetches data: callers pass the lane
 * issues they already show, after their own filters (hidden coordination, search), plus `now`.
 *
 * Model:
 * - History: the most recent 40 positive start → close durations within 30 days, with a known
 *   workStartedAt (falling back to startedAt), minus integration waits (#392). Unknown/future/invalid
 *   closures never calibrate.
 * - Size: approximatePoints supplies explicit label values or conservative local 1–3 point scores, not measured complexity.
 * - Time weight (#510): an issue of p points takes sizeWeight(p) = √p times the time of a 1-point
 *   issue. Replays showed work time grows much more slowly than the point size (#509), so a linear
 *   weight made 1-point forecasts too short and 3-point forecasts too long.
 * - Calibration: rate = duration ÷ sizeWeight(points). Discard rates above 6× the raw sample median,
 *   then use the retained median per repository (`msPerPoint`, the time of a 1-point issue); fewer
 *   than MIN_SAMPLES retained gives no estimate.
 * - In progress: max(0, sizeWeight(points) × msPerPoint − spent). The longest remaining item
 *   decides. Past-due items count as zero (never negative) and unknown starts need their full
 *   point-based duration.
 * - Sub-issues (#279): an open parent in the estimated issues forms a group with its sub-issues
 *   (recursively, when `children` is supplied). The group is one item sized by the group size (#472):
 *   max(the parent's own points, Σ points of its counted descendants), where open descendants and
 *   closed ones whose time is deducted count, each once, so splitting work never shrinks the estimate:
 *   spent = the parent's own in-progress time + Σ each descendant's spent time, where a running
 *   descendant counts now − its start and a closed descendant counts its positive start → close
 *   interval when closed within the window; backlog or unknown descendants count zero. So
 *   remaining = max(0, parent estimate − parent elapsed − Σ descendant spent). Descendants that
 *   are themselves open estimated issues are absorbed into the group and never count as separate
 *   items or backlog points, so neither their remaining nor their spent time is counted twice.
 *   A group is in progress when the parent or any open descendant is in progress; otherwise it
 *   stays in the backlog with its spent time deducted from its backlog points. History calibration is
 *   unchanged. The parent's own card/row forecast (issueGroupEstimate, #281) applies the same rule
 *   to its own subtree once its sub-issues are loaded, and the overview story points count each
 *   group once, by its group size, in the column the group is estimated in. The In progress timeout
 *   and a closed parent's estimate comparison use the same group size. Column counts
 *   count the same groups (#287); a member reached through any sub-issue path is absorbed; on a
 *   combined board a walk stops at issues another repository estimates; and an unknown start
 *   with deducted sub-issue time is not reported as assuming the full estimate.
 * - Active time (#392): an In progress issue's spent time counts only active work. While it waits
 *   for integration (`integration-ready` without an active work label) its time is frozen, it does
 *   not count down and it is not running for parallelism or timeouts.
 * - Parallelism: the time-weighted average number of issues in progress while at least one was in
 *   progress, over the window: sum of in-progress durations (history plus current in-progress
 *   issues, clipped to the window) divided by the length of their union. Idle periods such as
 *   nights do not dilute it. Never below 1.
 * - Backlog: in-progress remaining time + Σ backlog group durations (sizeWeight(points) × msPerPoint,
 *   minus spent sub-issue time) ÷ parallelism, since backlog work starts when capacity frees up.
 * - Combined board: repositories work independently in parallel, so each column finishes when
 *   the slowest repository finishes (maximum per column). Repositories without an estimate are
 *   skipped.
 */
export const ESTIMATE_WINDOW_DAYS = 30;
export const MAX_ESTIMATE_WINDOW_DAYS = 90;
export const MIN_SAMPLES = 3;
export const MAX_HISTORY_SAMPLES = 40;
export const EXTREME_DURATION_MULTIPLIER = 6;
export const MIN_CALIBRATION_DURATION_MS = 60000;
export const MIN_CALIBRATION_RATE_MULTIPLIER = 0.1;
const DAY_MS = 86400000;

/**
 * Relative work time of an issue of `points` (#510): √points, so a 1-point issue weighs 1 and a 4-point
 * issue 2. Story points shown on the board stay unchanged; only the time calculation uses the weight.
 */
export function sizeWeight(points: number): number {
  return points > 0 ? Math.sqrt(points) : 0;
}
/** Time per weight unit of one closure: its duration divided by the weight of its size. */
const sampleRate = (sample: HistorySample) => sample.durationMs / sizeWeight(approximatePoints(sample.issue));

export interface HistorySample {
  issue: Issue;
  startedMs: number;
  closedMs: number;
  durationMs: number;
}
export interface EstimateBasis {
  /** Number of retained recent closures after extreme-duration filtering, capped at MAX_HISTORY_SAMPLES. */
  samples: number;
  /** Median retained duration for existing consumers; forecasts use msPerPoint. */
  typicalMs: number | null;
  /**
   * Calibrated time of a 1-point issue: the median of duration ÷ sizeWeight(points). An issue of p
   * points is forecast as sizeWeight(p) × msPerPoint (#510).
   */
  msPerPoint: number | null;
  windowDays: number;
  /** Average concurrent in-progress issues, at least 1. */
  parallelism: number;
}
export interface ProgressItemEstimate {
  issue: Issue;
  remainingMs: number;
  points: number;
  overdue: boolean;
  /** Start time was unknown; the full point-based duration is assumed. */
  unknownStart: boolean;
  /** Time already spent on the parent's sub-issues and deducted from this item (#279). */
  subIssueSpentMs: number;
  /** Sub-issues whose spent time was examined for this item. */
  subIssues: number;
  /** Whether the remaining time is currently decreasing with the clock. */
  counting: boolean;
}
export interface ColumnEstimate {
  /** Issues in the column. */
  count: number;
  /** Sum of explicit or locally estimated issue sizes in this column. */
  points: number;
  /** Time until the column is done, from `now`. */
  remainingMs: number;
}
export interface ProgressEstimate extends ColumnEstimate {
  /** Issues past the typical time; they count as 0 remaining. */
  overdue: number;
  unknownStart: number;
  items: ProgressItemEstimate[];
}
export interface RepositoryEstimate {
  basis: EstimateBasis;
  /** Null when the column is empty or there is no typical time. */
  progress: ProgressEstimate | null;
  /** Null when the backlog is empty or there is no typical time. */
  backlog: ColumnEstimate | null;
}
export interface CombinedEstimate {
  /** Repositories that contributed a typical time. */
  repositories: number;
  samples: number;
  windowDays: number;
  progress: (ColumnEstimate & { overdue: number }) | null;
  backlog: ColumnEstimate | null;
}
/** A direct sub-issue, with its own repository's rules for column classification. */
export interface SubIssueWork { issue: Issue; rules?: Rules }
export interface EstimateOptions {
  rules?: Rules;
  /** Direct sub-issues per parent issue id, for deducting sub-issue time from the parent (#279). */
  children?: ReadonlyMap<number, readonly SubIssueWork[]>;
  /**
   * Open estimated issues that another repository on the same board estimates itself (#287): a
   * sub-issue walk neither counts nor descends into them, so each sub-issue is deducted at most once.
   */
  external?: ReadonlySet<number>;
  windowDays?: number;
  sampleLimit?: number;
  /**
   * Whether to adaptively fall back to a wider historical window (up to MAX_ESTIMATE_WINDOW_DAYS) when recent closures are sparse (#447).
   * Only for complete closing history such as Statistics: board lanes load closures from the last 30 days
   * only, so there the fallback would merely keep aged closures until the next sync drops them (#519).
   */
  adaptiveWindow?: boolean;
}

const time = (value: string | null | undefined) => (value ? Date.parse(value) : NaN);
const issuesOf = (issues: Issue[]) => issues.filter((issue) => !issue.pull_request);

/** Most recent eligible closures in the rolling window, capped before calibration and concurrency. */
export function historySamples(
  issues: Issue[],
  now: number,
  { rules = {}, windowDays = ESTIMATE_WINDOW_DAYS, sampleLimit = MAX_HISTORY_SAMPLES }: EstimateOptions = {},
): HistorySample[] {
  const cutoff = now - windowDays * DAY_MS;
  const samples: HistorySample[] = [];
  for (const issue of issuesOf(issues)) {
    if (column(issue, rules) !== "closed") continue;
    const startedMs = time(issue.workStartedAt ?? issue.startedAt), closedMs = time(issue.closed_at);
    if (!Number.isFinite(startedMs) || !Number.isFinite(closedMs)) continue;
    if (closedMs < cutoff || closedMs > now || closedMs <= startedMs) continue;
    const durationMs = closedWorkMs(issue);
    if (!Number.isFinite(durationMs)) continue;
    samples.push({ issue, startedMs, closedMs, durationMs });
  }
  return samples.sort((a, b) => b.closedMs - a.closedMs || b.issue.id - a.issue.id).slice(0, sampleLimit);
}

/**
 * First millisecond after a currently included closure leaves the inclusive rolling window. With the
 * adaptive window (#447) a closure leaving the 90-day fallback can also change the estimate, even
 * while the 30-day window still holds closures, so both windows are considered (#519).
 */
export function nextHistoryExpiry(issues: Issue[], now: number, options: EstimateOptions = {}): number | null {
  const expiries = (windowDays: number) => historySamples(issues, now, { ...options, windowDays })
    .map(sample => sample.closedMs + windowDays * DAY_MS + 1);
  const next = [...expiries(options.windowDays ?? ESTIMATE_WINDOW_DAYS),
    ...(options.windowDays === undefined && options.adaptiveWindow !== false ? expiries(MAX_ESTIMATE_WINDOW_DAYS) : [])];
  return next.length ? Math.min(...next) : null;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Suspected interrupted runs and trivial instant-closure anomalies must not distort future forecasts
 * or historical concurrency (#447).
 * Normalize by size before comparing: a large issue taking proportionately longer is valid.
 * Use one robust median of the raw window; do not iteratively trim legitimate slow work.
 */
export function calibrationSamples(samples: HistorySample[]): HistorySample[] {
  if (samples.length < MIN_SAMPLES) return samples;
  const rates = samples.map(sampleRate);
  const center = median(rates)!;
  return samples.filter((sample, index) => {
    const rate = rates[index]!;
    const tooShort = sample.durationMs < MIN_CALIBRATION_DURATION_MS && rate < center * MIN_CALIBRATION_RATE_MULTIPLIER;
    const tooLong = rate > center * EXTREME_DURATION_MULTIPLIER;
    return !tooShort && !tooLong;
  });
}

/** Median sample duration, or null with fewer than `MIN_SAMPLES` samples. */
export function typicalDuration(samples: HistorySample[]): number | null {
  return samples.length < MIN_SAMPLES ? null : median(samples.map((s) => s.durationMs));
}

/**
 * Time-weighted average number of concurrent in-progress issues while any was in progress,
 * within the window ending at `now`. Intervals are history samples and current in-progress
 * issues with a known start (running until `now`). At least 1.
 */
export function parallelism(
  samples: HistorySample[],
  inProgress: Issue[],
  now: number,
  windowDays = ESTIMATE_WINDOW_DAYS,
  rules: Rules = {},
): number {
  const windowStart = now - windowDays * DAY_MS;
  const intervals: [number, number][] = [];
  const add = (start: number, end: number) => {
    const from = Math.max(start, windowStart), to = Math.min(end, now);
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) intervals.push([from, to]);
  };
  for (const sample of samples) add(sample.startedMs, sample.closedMs);
  // Only running active work occupies capacity; an integration wait does not (#392).
  for (const issue of inProgress) add(time(activeWorkStart(issue, rules)), now);
  if (!intervals.length) return 1;
  intervals.sort((a, b) => a[0] - b[0]);
  let busy = 0, total = 0, [from, to] = intervals[0]!;
  for (const [start, end] of intervals) {
    total += end - start;
    if (start > to) { busy += to - from; from = start; to = end; } else to = Math.max(to, end);
  }
  busy += to - from;
  return Math.max(1, total / busy);
}

/** Estimate for one repository's already filtered lane issues. */
export function repositoryEstimate(
  issues: Issue[],
  now: number,
  options: EstimateOptions = {},
): RepositoryEstimate {
  const { rules = {}, windowDays = ESTIMATE_WINDOW_DAYS } = options;
  const list = issuesOf(issues);
  let effectiveWindowDays = windowDays;
  let rawSamples = historySamples(list, now, options);
  let samples = calibrationSamples(rawSamples);
  if (samples.length < MIN_SAMPLES && options.windowDays === undefined && options.adaptiveWindow !== false) {
    const wider = historySamples(list, now, { ...options, windowDays: MAX_ESTIMATE_WINDOW_DAYS });
    const widerSamples = calibrationSamples(wider);
    if (widerSamples.length >= MIN_SAMPLES) {
      samples = widerSamples;
      effectiveWindowDays = MAX_ESTIMATE_WINDOW_DAYS;
    }
  }
  const typicalMs = typicalDuration(samples);
  const msPerPoint = samples.length < MIN_SAMPLES ? null : median(samples.map(sampleRate));
  const active = list.filter((issue) => column(issue, rules) === "progress");
  const waiting = list.filter((issue) => column(issue, rules) === "backlog");
  const basis: EstimateBasis = {
    samples: samples.length,
    typicalMs,
    msPerPoint,
    windowDays: effectiveWindowDays,
    parallelism: parallelism(samples, active, now, effectiveWindowDays, rules),
  };
  if (msPerPoint === null) return { basis, progress: null, backlog: null };
  const groups = subIssueGroups([...active, ...waiting], now, rules, windowDays, options.children, options.external);
  const items = groups.filter(group => group.inProgress).map(({ root: issue, ownProgress, spentMs, running, descendants, size }): ProgressItemEstimate => {
    const points = size.points, durationMs = sizeWeight(points) * msPerPoint;
    const own = ownWork(issue, rules, now);
    // Unknown start means the full estimate is assumed; deducted sub-issue time makes it neither full nor contradictory (#287).
    const unknownStart = ownProgress && !own.known && spentMs === 0;
    const ownMs = ownProgress ? own.spentMs : 0;
    const left = durationMs - ownMs - spentMs;
    const ownRunning = ownProgress && own.running;
    return { issue, points, remainingMs: Math.max(0, left), overdue: left < 0, unknownStart,
      subIssueSpentMs: spentMs, subIssues: descendants, counting: left > 0 && (ownRunning || running) };
  });
  const backlogGroups = groups.filter(group => !group.inProgress);
  const waitingMs = backlogGroups.reduce((sum, group) => sum + Math.max(0, sizeWeight(group.size.points) * msPerPoint - group.spentMs), 0);
  const progressMs = items.reduce((longest, item) => Math.max(longest, item.remainingMs), 0);
  return {
    basis,
    progress: items.length
      ? {
          count: items.length,
          points: items.reduce((sum, item) => sum + item.points, 0),
          remainingMs: progressMs,
          overdue: items.filter((item) => item.overdue).length,
          unknownStart: items.filter((item) => item.unknownStart).length,
          items,
        }
      : null,
    // The Backlog column is done when its own remaining roots and any promoted parent groups are done.
    // Count and points cover the same groups (#287): a promoted parent counts in In progress only.
    backlog: waiting.length
      ? { count: backlogGroups.length, points: backlogGroups.reduce((sum, group) => sum + group.size.points, 0),
          remainingMs: progressMs + waitingMs / basis.parallelism }
      : null,
  };
}

/** Time already spent on one sub-issue: running time, or a closed interval inside the window. */
export function subIssueSpentMs(child: SubIssueWork, fallbackRules: Rules, now: number, windowDays = ESTIMATE_WINDOW_DAYS) {
  const { issue } = child, state = column(issue, child.rules ?? fallbackRules);
  // `counted`: the sub-issue's size belongs to the group size (#472). A closed one counts only while
  // its time is deducted, so remaining = size − spent stays consistent as closures leave the window.
  if (issue.pull_request) return { spentMs: 0, running: false, open: false, counted: false };
  if (state === "progress") {
    const own = ownWork(issue, child.rules ?? fallbackRules, now);
    return { spentMs: own.spentMs, running: own.running, open: true, counted: true };
  }
  if (state === "closed") {
    const end = time(issue.closed_at), spent = closedWorkMs(issue);
    const valid = Number.isFinite(spent) && end <= now && end >= now - windowDays * DAY_MS;
    return { spentMs: valid ? spent : 0, running: false, open: false, counted: valid };
  }
  return { spentMs: 0, running: false, open: issue.state === "open", counted: issue.state === "open" };
}

/** `size` is the group size (#472): max(the root's own points, Σ counted descendant points). */
export interface SubIssueGroup { root: Issue; ownProgress: boolean; inProgress: boolean; spentMs: number; running: boolean; descendants: number; size: StoryPoints }
/**
 * Sub-issue work below one root: Σ descendant spent time, whether one runs, their count, open progress
 * and Σ sizes of the counted descendants (null when none counts).
 */
export interface SubIssueGroupWork { spentMs: number; running: boolean; descendants: number; openInProgress: boolean; size: StoryPoints | null }

/**
 * Visits each descendant of `rootId` once (deduplicated by id, cycle-safe). Issues in `external` are
 * estimated by another repository on the same board, so neither they nor their subtree are visited.
 */
function eachDescendant(rootId: number, children: ReadonlyMap<number, readonly SubIssueWork[]> | undefined,
  external: ReadonlySet<number> | undefined, visit: (child: SubIssueWork) => void) {
  const seen = new Set([rootId]);
  const walk = (id: number) => {
    for (const child of children?.get(id) ?? []) {
      if (seen.has(child.issue.id)) continue;
      seen.add(child.issue.id);
      if (external?.has(child.issue.id)) continue;
      visit(child);
      walk(child.issue.id);
    }
  };
  walk(rootId);
}

/**
 * Walks one root's descendants (deduplicated by id, cycle-safe) and adds each one's spent time
 * exactly once. `members` are the open estimated board issues, preferred for start times and rules.
 */
export function subIssueGroupWork(root: Issue, members: ReadonlyMap<number, Issue>, now: number, rules: Rules,
  windowDays: number, children: ReadonlyMap<number, readonly SubIssueWork[]> | undefined,
  external?: ReadonlySet<number>): SubIssueGroupWork {
  const work: SubIssueGroupWork = { spentMs: 0, running: false, descendants: 0, openInProgress: false, size: null };
  const sizes: StoryPoints[] = [];
  eachDescendant(root.id, children, external, child => {
    // Prefer the estimated board copy, which carries start times and the group's rules.
    const member = members.get(child.issue.id);
    const entry = member ? { issue: member, rules: child.rules ?? rules } : child;
    const spent = subIssueSpentMs(entry, rules, now, windowDays);
    work.descendants++;
    work.spentMs += spent.spentMs;
    work.running ||= spent.running;
    if (spent.open && column(entry.issue, entry.rules ?? rules) === "progress") work.openInProgress = true;
    if (spent.counted) sizes.push(storyPoints(entry.issue));
  });
  if (sizes.length) work.size = addStoryPoints(sizes);
  return work;
}

/**
 * For repositories estimated side by side on one board (combined board, overview), the open
 * estimated issue ids of every other repository, per repository (#287). Passed as `external`.
 */
export function otherRepositoryMembers(groups: readonly { issues: readonly Issue[]; rules?: Rules }[]): Set<number>[] {
  const own = groups.map(group => issuesOf([...group.issues]).filter(issue => {
    const state = column(issue, group.rules ?? {});
    return state === "progress" || state === "backlog";
  }).map(issue => issue.id));
  return own.map((_, index) => new Set(own.flatMap((ids, other) => other === index ? [] : ids)));
}

/** Open estimated issues of one repository, grouped exactly as the column estimates group them. */
export function estimateGroups(issues: Issue[], now: number, options: EstimateOptions = {}): SubIssueGroup[] {
  const { rules = {}, windowDays = ESTIMATE_WINDOW_DAYS } = options;
  const list = issuesOf(issues);
  const open = [...list.filter(issue => column(issue, rules) === "progress"), ...list.filter(issue => column(issue, rules) === "backlog")];
  return subIssueGroups(open, now, rules, windowDays, options.children, options.external);
}

/**
 * Groups open estimated issues under their topmost open estimated ancestor. Each descendant
 * (deduplicated by id, cycle-safe) adds its spent time exactly once to that root. A member reached
 * through any path, also through sub-issues outside the list, is absorbed (#287), since the root's
 * walk already counts its time; a path stops at an `external` issue, which is estimated elsewhere.
 */
function subIssueGroups(open: Issue[], now: number, rules: Rules, windowDays: number,
  children: ReadonlyMap<number, readonly SubIssueWork[]> | undefined, external?: ReadonlySet<number>): SubIssueGroup[] {
  const members = new Map(open.map(issue => [issue.id, issue]));
  const reached = (id: number) => {
    const ids: number[] = [];
    eachDescendant(id, children, external, child => { if (members.has(child.issue.id)) ids.push(child.issue.id); });
    return ids;
  };
  const absorbed = new Set<number>();
  if (children) for (const issue of open) for (const id of reached(issue.id)) absorbed.add(id);
  // A (malformed) cycle of absorbed members would lose them all; keep such issues as their own roots.
  const reachable = new Set<number>();
  if (children) for (const issue of open) if (!absorbed.has(issue.id)) for (const id of reached(issue.id)) reachable.add(id);
  return open.filter(issue => !absorbed.has(issue.id) || !reachable.has(issue.id)).map(root => {
    const ownProgress = column(root, rules) === "progress";
    const work = subIssueGroupWork(root, members, now, rules, windowDays, children, external);
    return { root, ownProgress, inProgress: ownProgress || work.openInProgress, spentMs: work.spentMs, running: work.running,
      descendants: work.descendants, size: issueGroupSize(root, work) };
  });
}

/**
 * An open In progress issue's own active time (#392): running work counts from its active start; an
 * integration wait keeps the active time reached before it, without running. Unknown starts and
 * future starts are neither known nor running.
 */
export function ownWork(issue: Issue, rules: Rules, now: number): { spentMs: number; running: boolean; known: boolean } {
  const start = time(activeWorkStart(issue, rules));
  if (Number.isFinite(start)) return start <= now ? { spentMs: now - start, running: true, known: true } : { spentMs: 0, running: false, known: false };
  const frozen = awaitsIntegration(issue, rules) ? activeWorkMs(issue, now, rules) : NaN;
  return Number.isFinite(frozen) && frozen >= 0 ? { spentMs: frozen, running: false, known: true } : { spentMs: 0, running: false, known: false };
}

/** A parent's group size (#472), or the issue's own size when its sub-issues are not loaded. */
export function issueGroupSize(issue: Issue, group?: Pick<SubIssueGroupWork, "size"> | null): StoryPoints {
  return groupStoryPoints(storyPoints(issue), group?.size);
}

/**
 * Individual forecast uses the same calibrated rate and size as column estimates. `points` overrides
 * the issue's own size, for a parent's group size (#472).
 */
export function issueEstimate(issue: Issue, msPerPoint: number | null | undefined, now: number, inProgress: boolean, rules: Rules = {},
  points = approximatePoints(issue)) {
  if (msPerPoint == null || !Number.isFinite(msPerPoint) || msPerPoint <= 0) return null;
  const totalMs = sizeWeight(points) * msPerPoint;
  if (!Number.isFinite(totalMs)) return null;
  const own = ownWork(issue, rules, now);
  // Unknown or future starts cannot justify a remaining-time countdown.
  if (!inProgress || !own.known) return { totalMs, remainingMs: null, overdue: false };
  const remaining = totalMs - own.spentMs;
  return { totalMs, remainingMs: Math.max(0, remaining), overdue: remaining < 0 };
}

export interface IssueGroupForecast {
  totalMs: number;
  /** Remaining time for the issue's group; null when nothing justifies a countdown. */
  remainingMs: number | null;
  overdue: boolean;
  /** Time over the estimate when overdue, otherwise 0. */
  overtimeMs: number;
  /** The issue's own deducted in-progress time. */
  ownSpentMs: number;
  /** Time spent on its sub-issues and deducted from its estimate (#281). */
  subIssueSpentMs: number;
  subIssues: number;
  /** Whether the issue itself or one of its sub-issues is running, so spent time grows. */
  running: boolean;
  /** Whether the remaining time is decreasing with the clock (or about to turn overdue). */
  counting: boolean;
}

/**
 * Per-card forecast with the column estimate's sub-issue group rule (#281): remaining =
 * max(0, group size estimate − own elapsed − Σ sub-issue spent), sized like the group (#472). Without `group` (sub-issues not loaded,
 * or none) it equals issueEstimate. A backlog parent gets a countdown only once sub-issue work
 * has started, matching its group moving into the In progress badge.
 */
export function issueGroupEstimate(issue: Issue, msPerPoint: number | null | undefined, now: number, inProgress: boolean,
  group?: SubIssueGroupWork | null, rules: Rules = {}): IssueGroupForecast | null {
  const base = issueEstimate(issue, msPerPoint, now, inProgress, rules, issueGroupSize(issue, group).points);
  if (!base) return null;
  const subIssueSpentMs = group?.spentMs ?? 0, subIssues = group?.descendants ?? 0, running = !!group?.running;
  const own = inProgress ? ownWork(issue, rules, now) : { spentMs: 0, running: false, known: false };
  const ownRunning = own.running, ownSpentMs = own.spentMs;
  const deducted = subIssueSpentMs > 0 || running || !!group?.openInProgress;
  if (!ownRunning && !deducted) return { ...base, overtimeMs: Math.max(0, ownSpentMs - base.totalMs), ownSpentMs, subIssueSpentMs, subIssues, running: false, counting: false };
  const left = base.totalMs - ownSpentMs - subIssueSpentMs;
  return { totalMs: base.totalMs, remainingMs: Math.max(0, left), overdue: left < 0, overtimeMs: Math.max(0, -left),
    ownSpentMs, subIssueSpentMs, subIssues, running: ownRunning || running, counting: left >= 0 && (ownRunning || running) };
}

/** Combined board: repositories work in parallel, so each column takes the slowest repository. */
export function combinedEstimate(estimates: RepositoryEstimate[]): CombinedEstimate | null {
  const known = estimates.filter((estimate) => estimate.basis.typicalMs !== null);
  if (!known.length) return null;
  const progress = known.flatMap((e) => (e.progress ? [e.progress] : []));
  const backlog = known.flatMap((e) => (e.backlog ? [e.backlog] : []));
  return {
    repositories: known.length,
    samples: known.reduce((sum, e) => sum + e.basis.samples, 0),
    windowDays: Math.max(...known.map((e) => e.basis.windowDays)),
    progress: progress.length
      ? {
          count: progress.reduce((sum, p) => sum + p.count, 0),
          points: progress.reduce((sum, p) => sum + p.points, 0),
          remainingMs: Math.max(...progress.map((p) => p.remainingMs)),
          overdue: progress.reduce((sum, p) => sum + p.overdue, 0),
        }
      : null,
    backlog: backlog.length
      ? {
          count: backlog.reduce((sum, b) => sum + b.count, 0),
          points: backlog.reduce((sum, b) => sum + b.points, 0),
          remainingMs: Math.max(...backlog.map((b) => b.remainingMs)),
        }
      : null,
  };
}

/** Compact approximate duration such as "≈ 25 min", "≈ 3 h 10 min" or "≈ 2 d 4 h". */
export function estimateLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return t("< 1 min");
  if (minutes < 60) return t("≈ {minutes} min", { minutes });
  const hours = Math.round(ms / 3600000);
  if (minutes < 24 * 60) {
    const whole = Math.floor(minutes / 60), rest = minutes % 60;
    return rest ? t("≈ {hours} h {minutes} min", { hours: whole, minutes: rest }) : t("≈ {hours} h", { hours: whole });
  }
  const days = Math.floor(hours / 24), restHours = hours % 24;
  return restHours ? t("≈ {days} d {hours} h", { days, hours: restHours }) : t("≈ {days} d", { days });
}

/** Observed work duration, compared with other recent closures rather than calibrating against itself. */
export function closedIssueOutcome(issue: Issue, history: HistorySample[], now: number) {
  const end = time(issue.closed_at), actualMs = closedWorkMs(issue);
  if (issue.pull_request || issue.state !== "closed" || !Number.isFinite(actualMs) || end > now) return null;
  return outcomeForActual(issue, actualMs, history);
}

/** Closed parent duration: sum complete member intervals, otherwise use one complete group span. */
export function closedIssueGroupOutcome(issue: Issue, children: Issue[], history: HistorySample[], now: number) {
  if (!children.length) return closedIssueOutcome(issue, history, now);
  if (issue.pull_request || issue.state !== "closed") return null;
  const members = [issue, ...children];
  const intervals = members.map(member => {
    const start = time(member.workStartedAt ?? member.startedAt), end = time(member.closed_at);
    return { start, end, activeMs: closedWorkMs(member), validEnd: member.state === "closed" && Number.isFinite(end) && end <= now };
  });
  // Every child must be present and closed for either metric to describe the whole group.
  if (intervals.some(interval => !interval.validEnd)) return null;
  const knownIntervals = intervals.filter(interval => Number.isFinite(interval.start) && interval.start < interval.end);
  let actualMs: number, aggregation: "sum" | "span";
  if (knownIntervals.length === intervals.length) {
    // Integration waits are not work (#392).
    actualMs = knownIntervals.reduce((sum, interval) => sum + (Number.isFinite(interval.activeMs) ? interval.activeMs : interval.end - interval.start), 0);
    aggregation = "sum";
  } else {
    const starts = intervals.filter(interval => interval.start < interval.end).map(interval => interval.start).filter(Number.isFinite);
    if (!starts.length) return null;
    actualMs = Math.max(...intervals.map(interval => interval.end)) - Math.min(...starts);
    if (!(actualMs > 0)) return null;
    aggregation = "span";
  }
  // The group is compared with its group size (#472); all its sub-issues are closed here.
  const points = groupStoryPoints(storyPoints(issue), addStoryPoints(children.map(child => storyPoints(child)))).points;
  const outcome = outcomeForActual(issue, actualMs, history, points);
  return outcome ? { ...outcome, aggregation } : null;
}

function outcomeForActual(issue: Issue, actualMs: number, history: HistorySample[], points = approximatePoints(issue)) {
  const others = calibrationSamples(history.filter(sample => sample.issue.id !== issue.id).slice(0, MAX_HISTORY_SAMPLES));
  const rate = others.length < MIN_SAMPLES ? null : median(others.map(sampleRate));
  return { actualMs, estimatedMs: rate === null ? null : rate * sizeWeight(points) };
}
