import { validRepositoryOwnerDisplay, type RepositoryOwnerDisplay } from "./repository-display-name";
import { parseInactiveGraceMinutes } from "./sidebar";
import { normalizeTimeoutSettings } from "./timeouts";
import { reconcileRepositoryColors, validRepositoryColor } from "./repository-color";
import { validColumnLimit } from "./column-limits";
import { boardGroupingFrom, validBoardGrouping, type BoardGrouping } from "./board-grouping";
import { reconcileOrder } from "./project-layout";
import {
  statisticsMetrics, statisticsRanges, statisticsResolutions, statisticsWindowMs, validStatisticsBound,
  type StatisticsMetric, type StatisticsRangePreset, type StatisticsResolution,
} from "./statistics";
import type { Rules } from "./model";

/**
 * Optical schema v2 transfers chosen preferences, never snapshots or local device state.
 * Missing fields preserve receiver choices; unknown fields are ignored for forward compatibility.
 * Read/activity versions stay receiver-local and account-bound.
 * Camera, notification/OS grants, audio unlock, caches, transient errors and expanded issue
 * details are device/session state. notificationRepos records desired subscriptions only.
 */
export interface HandoffStatisticsFilter {
  collapsed?: boolean;
  from: string;
  to: string;
  label: string;
  contributor: string;
  metric: StatisticsMetric;
  metrics?: StatisticsMetric[];
  range?: StatisticsRangePreset;
  resolution?: StatisticsResolution;
}
export type HandoffStatisticsPreferences = Record<string, HandoffStatisticsFilter>;
export interface HandoffPreferences {
  repositoryOwnerDisplay?: RepositoryOwnerDisplay;
  repositoryColors?: Record<string, string>;
  projectOrder?: string[];
  collapsedRepos?: string[];
  columnLimit?: number;
  repositoryColumnLimits?: Record<string, number>;
  notificationRepos?: string[];
  notificationSounds?: boolean;
  language?: "auto" | "sv" | "en";
  query?: string;
  repositoryQueries?: Record<string, string>;
  repoQuery?: string;
  hideCoordination?: boolean;
  /** Legacy boolean, still written as `boardGrouping === "split"` for older readers (#390). */
  splitByRepository?: boolean;
  /** Joined, split per repository or swimlanes (#390); wins over splitByRepository when present. */
  boardGrouping?: BoardGrouping;
  /** One global card/list choice for every repository and the combined board (#147). */
  listMode?: boolean;
  /** @deprecated Read only: per-repository list choice from #127, migrated to listMode. */
  listRepos?: string[];
  /** @deprecated Read only: combined-board list choice from #127, migrated to listMode. */
  combinedList?: boolean;
  /** @deprecated Read-only minute setting; receivers migrate to estimate defaults. */
  timeoutMinutes?: number;
  timeoutEnabled?: boolean;
  timeoutOverrunPercent?: number;
  /** Minutes a repository stays active after its last closed issue (#430). */
  inactiveGraceMinutes?: number;
  /** In progress grouped by orchestra (#541). */
  groupOrchestras?: boolean;
  currentView?: "overview" | "statistics";
  statistics?: HandoffStatisticsPreferences;
}
export interface HandoffPreferenceState extends HandoffPreferences {
  selected: string[];
  rules: Record<string, Rules>;
}
export const handoffRepository = (value: unknown): value is string => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value) && ![".", ".."].includes(value.split("/")[1]!);
export const handoffRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export function handoffRepositoryList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100 && value.every(handoffRepository) &&
    new Set(value.map(repo => repo.toLowerCase())).size === value.length;
}
function text(value: unknown): value is string { return typeof value === "string" && value.length <= 500; }
function repoMap(value: unknown, valid: (value: unknown) => boolean): boolean {
  return handoffRecord(value) && Object.keys(value).length <= 100 &&
    new Set(Object.keys(value).map(repo => repo.toLowerCase())).size === Object.keys(value).length &&
    Object.entries(value).every(([repo, setting]) => handoffRepository(repo) && valid(setting));
}
/** from/to: "YYYY-MM-DD" (legacy) or UTC "YYYY-MM-DDTHH:mm" (#168); the receiver clamps them to its period. */
function validWindow(from: unknown, to: unknown): boolean {
  return validStatisticsBound(from) && validStatisticsBound(to) && Number.isFinite(statisticsWindowMs({ from, to }).start);
}
const validators: Record<keyof HandoffPreferences, (value: unknown) => boolean> = {
  repositoryOwnerDisplay: validRepositoryOwnerDisplay,
  repositoryColors: value => repoMap(value, validRepositoryColor),
  projectOrder: handoffRepositoryList, collapsedRepos: handoffRepositoryList,
  columnLimit: validColumnLimit, repositoryColumnLimits: value => repoMap(value, validColumnLimit),
  notificationRepos: handoffRepositoryList, language: value => ["auto", "sv", "en"].includes(value as string),
  notificationSounds: value => typeof value === "boolean",
  query: text, repositoryQueries: value => repoMap(value, text), repoQuery: text,
  hideCoordination: value => typeof value === "boolean",
  splitByRepository: value => typeof value === "boolean",
  boardGrouping: validBoardGrouping,
  groupOrchestras: value => typeof value === "boolean",
  listMode: value => typeof value === "boolean",
  listRepos: handoffRepositoryList, combinedList: value => typeof value === "boolean",
  timeoutEnabled: value => typeof value === "boolean",
  timeoutOverrunPercent: value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1000,
  inactiveGraceMinutes: value => parseInactiveGraceMinutes(value) !== null && typeof value === "number",
  timeoutMinutes: value => typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 10080,
  currentView: value => value === "overview" || value === "statistics",
  statistics: value => repoMap(value, filter => handoffRecord(filter) &&
    ["from", "to", "label", "contributor", "metric"].every(key => Object.hasOwn(filter, key)) &&
    Object.keys(filter).every(key => ["from", "to", "label", "contributor", "metric", "metrics", "range", "resolution", "collapsed"].includes(key)) &&
    (filter.collapsed === undefined || typeof filter.collapsed === "boolean") &&
    validWindow(filter.from, filter.to) &&
    text(filter.label) && text(filter.contributor) && statisticsMetrics.includes(filter.metric as StatisticsMetric) &&
    (filter.metrics === undefined || (Array.isArray(filter.metrics) && filter.metrics.length >= 1 && filter.metrics.length <= statisticsMetrics.length && filter.metrics.every(m => statisticsMetrics.includes(m as StatisticsMetric)))) &&
    (filter.range === undefined || statisticsRanges.includes(filter.range as StatisticsRangePreset)) &&
    (filter.resolution === undefined || statisticsResolutions.includes(filter.resolution as StatisticsResolution))),
};

/** Validate every known field atomically, returning only supported preference keys. */
export function parseHandoffPreferences(value: unknown): HandoffPreferences {
  if (!handoffRecord(value)) throw new Error("Invalid handoff preferences");
  const supported: Record<string, unknown> = {};
  for (const [key, validate] of Object.entries(validators)) {
    if (!Object.hasOwn(value, key)) continue;
    if (!validate(value[key])) throw new Error("Invalid handoff preference");
    // Copy JSON data so application edits cannot mutate the decoded transfer.
    supported[key] = JSON.parse(JSON.stringify(value[key]));
  }
  if (Object.hasOwn(supported, "timeoutMinutes") && !Object.hasOwn(supported, "timeoutEnabled") && !Object.hasOwn(supported, "timeoutOverrunPercent")) {
    delete supported.timeoutMinutes;
    Object.assign(supported, normalizeTimeoutSettings({}));
  }
  return supported as HandoffPreferences;
}

/**
 * Migrate #127's per-repository list choices to the single global listMode (#147).
 * An explicit listMode wins. Otherwise, with splitByRepository off, the combined board's
 * combinedList is kept; with it on, list mode applies when a strict majority of the selected
 * repositories were in listRepos (ties and no selection mean cards). A missing preferred field
 * falls back to the other legacy field, and without either the current choice is kept.
 */
export function migrateListMode(preferences: HandoffPreferences, selected: string[], current = false): boolean {
  if (preferences.listMode !== undefined) return preferences.listMode;
  const { listRepos, combinedList } = preferences;
  const majority = () => {
    const chosen = new Set(listRepos!.map(repo => repo.toLowerCase()));
    return selected.filter(repo => chosen.has(repo.toLowerCase())).length * 2 > selected.length;
  };
  const split = preferences.splitByRepository ?? true;
  if (!split && combinedList !== undefined) return combinedList;
  if (listRepos !== undefined) return majority();
  return combinedList ?? current;
}

/** Apply only readable repositories; canonicalize case to GitHub's actual repository names. */
export function mergeHandoffPreferences(
  current: HandoffPreferenceState,
  incoming: { selected: string[]; rules: Record<string, Rules>; preferences?: HandoffPreferences },
  accessibleNames: string[],
): HandoffPreferenceState {
  const accessible = new Map(accessibleNames.map(repo => [repo.toLowerCase(), repo]));
  const list = (names: string[]) => [...new Set(names.flatMap(name => accessible.get(name.toLowerCase()) || []))];
  const map = <T>(values: Record<string, T>) => Object.fromEntries(Object.entries(values).flatMap(([repo, value]) => {
    const name = accessible.get(repo.toLowerCase());
    return name ? [[name, value]] : [];
  }));
  const preferences = parseHandoffPreferences(incoming.preferences || {});
  const merged: HandoffPreferenceState = {
    ...current, ...preferences,
    selected: list(incoming.selected), rules: map(incoming.rules),
  };
  merged.listMode = migrateListMode({ ...preferences, splitByRepository: merged.splitByRepository }, merged.selected, current.listMode);
  delete merged.listRepos; delete merged.combinedList;
  // A sender without boardGrouping (older app or saved settings) keeps its split choice (#390).
  merged.boardGrouping = boardGroupingFrom(preferences, boardGroupingFrom(current));
  merged.splitByRepository = merged.boardGrouping === "split";
  if (merged.projectOrder) merged.projectOrder = reconcileOrder(list(merged.projectOrder), accessibleNames);
  for (const key of ["collapsedRepos", "notificationRepos"] as const) if (merged[key]) merged[key] = list(merged[key]);
  if (merged.repositoryColumnLimits) merged.repositoryColumnLimits = map(merged.repositoryColumnLimits);
  if (merged.repositoryQueries) merged.repositoryQueries = map(merged.repositoryQueries);
  if (merged.statistics) merged.statistics = map(merged.statistics);
  if (merged.repositoryColors) merged.repositoryColors = reconcileRepositoryColors(merged.selected, map(merged.repositoryColors));
  return merged;
}
