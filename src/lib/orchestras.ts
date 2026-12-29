import { awaitsIntegration, column, isActiveWork, isCoordination, type Issue, type Label, type Lane, type Rules } from "./model";
import { inactiveWork } from "./work-activity";

/**
 * An orchestra marks the issues it owns with `orkester: <name>` (#540). The exact label `orkester`
 * is a coordination issue instead (`isCoordination`) and names no orchestra.
 */
export function orchestraName(label: string): string | null {
  return /^orkester:\s*(\S.*)$/i.exec(label.trim())?.[1] ?? null;
}
/** GitHub labels are case-insensitive, so names differing only in case are one orchestra across repositories. */
export const orchestraKey = (name: string) => name.toLowerCase();
/** The orchestras named on an issue, in label order; normally one. */
export function issueOrchestras(issue: { labels: Pick<Label, "name">[] }): string[] {
  const names = new Map<string, string>();
  for (const label of issue.labels) {
    const name = orchestraName(label.name);
    if (name && !names.has(orchestraKey(name))) names.set(orchestraKey(name), name);
  }
  return [...names.values()];
}

/**
 * Whether a repository works with orchestras (#546): it defines the coordination label `orkester` or an
 * owner label. The former stays between sessions, unlike owner labels, which are often deleted.
 */
export function usesOrchestras(lane: Pick<Lane, "labels" | "issues">): boolean {
  const named = (label: Pick<Label, "name">) => /^orkester(?::|$)/i.test(label.name.trim());
  return lane.labels.some(named) || lane.issues.some(issue => issue.labels.some(named));
}

export interface OrchestraGroup<T> { key: string; name: string | null; entries: T[] }
/**
 * Groups a column by orchestra (#541): by name, issues without one last. The order inside a group is
 * the column's own. An issue with several owners stays in the group of its first, so it is shown once.
 */
export function groupByOrchestra<T>(entries: readonly T[], issue: (entry: T) => Issue): OrchestraGroup<T>[] {
  const groups = new Map<string, OrchestraGroup<T>>();
  for (const entry of entries) {
    const name = issueOrchestras(issue(entry))[0] ?? null, key = name === null ? "" : orchestraKey(name);
    const group = groups.get(key);
    if (group) group.entries.push(entry);
    else groups.set(key, { key, name, entries: [entry] });
  }
  return [...groups.values()].sort((a, b) => Number(a.name === null) - Number(b.name === null) || a.key.localeCompare(b.key));
}
/** The orchestras with issues in In progress (working or waiting for integration) among `issues` (#541). */
export function progressOrchestras(issues: readonly Issue[], rules: Rules = {}): string[] {
  const names = new Map<string, string>();
  for (const issue of issues) {
    if (issue.pull_request || isCoordination(issue) || column(issue, rules) !== "progress") continue;
    for (const name of issueOrchestras(issue)) if (!names.has(orchestraKey(name))) names.set(orchestraKey(name), name);
  }
  return [...names.values()].sort((a, b) => orchestraKey(a).localeCompare(orchestraKey(b)));
}

/** Read from GitHub labels and timestamps (#542): evidence of work, never proof of a live process. */
export type OrchestraState = "active" | "stalled" | "waiting" | "idle";
const stateOrder: OrchestraState[] = ["active", "stalled", "waiting", "idle"];
export interface OrchestraEntry { lane: Lane; issue: Issue; state: OrchestraState }
export interface Orchestra {
  key: string;
  name: string;
  /** The most active state among its issues. */
  state: OrchestraState;
  entries: OrchestraEntry[];
  /** Latest visible GitHub update on any of its issues; NaN when unknown. */
  updatedAt: number;
}
export const isWorking = (state: OrchestraState) => state === "active" || state === "stalled";
export function orchestraIssueState(issue: Issue, rules: Rules, now: number, unchecked = false): OrchestraState {
  // Outdated data cannot show that the work has stalled (#553).
  if (isActiveWork(issue, rules)) return !unchecked && inactiveWork(issue, rules, now) ? "stalled" : "active";
  return awaitsIntegration(issue, rules) ? "waiting" : "idle";
}
/** Every orchestra that owns an open issue, most active first. An issue with several owners is listed under each. */
export function listOrchestras(lanes: readonly Lane[], rules: Record<string, Rules>, now: number, unchecked?: ReadonlySet<string>): Orchestra[] {
  const found = new Map<string, Orchestra>();
  for (const lane of lanes) {
    if (lane.loading) continue;
    const laneRules = rules[lane.repo.full_name] ?? {};
    for (const issue of lane.issues) {
      if (issue.pull_request || issue.state === "closed" || isCoordination(issue)) continue;
      const state = orchestraIssueState(issue, laneRules, now, unchecked?.has(lane.repo.full_name)), updated = Date.parse(issue.updated_at);
      for (const name of issueOrchestras(issue)) {
        const key = orchestraKey(name);
        const orchestra = found.get(key) ?? { key, name, state, entries: [], updatedAt: NaN };
        found.set(key, orchestra);
        orchestra.entries.push({ lane, issue, state });
        if (Number.isFinite(updated) && !(orchestra.updatedAt >= updated)) orchestra.updatedAt = updated;
      }
    }
  }
  const started = ({ issue }: OrchestraEntry) => Date.parse(issue.startedAt || issue.created_at) || 0;
  const rank = (state: OrchestraState) => stateOrder.indexOf(state);
  for (const orchestra of found.values()) {
    orchestra.entries.sort((a, b) => rank(a.state) - rank(b.state) || started(a) - started(b));
    orchestra.state = orchestra.entries[0]!.state;
  }
  return [...found.values()].sort((a, b) => rank(a.state) - rank(b.state) || (b.updatedAt || 0) - (a.updatedAt || 0) || a.key.localeCompare(b.key));
}

/** `#orchestras` is the page and `#orchestras/<name>` one orchestra on it (#542, #543). */
export const orchestraRoute = (name: string) => "#orchestras/" + encodeURIComponent(name);
export const isOrchestrasHash = (hash: string) => /^#orchestras(?:\/[^/]+)?$/.test(hash);
export function orchestraFromHash(hash: string): string | null {
  const match = /^#orchestras\/([^/]+)$/.exec(hash);
  if (!match) return null;
  try { return decodeURIComponent(match[1]!); } catch { return null; }
}
