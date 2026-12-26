import { isCoordination, type Issue, type Lane, type RepositoryIssueEvent } from "./model";
import { issueOrchestras, orchestraKey, orchestraName } from "./orchestras";

/**
 * Closed issues per orchestra (#544), read from the repository events already collected for Statistics.
 * An orchestra normally removes its owner label as it closes the issue, so a closed issue's own labels
 * rarely name it.
 */

/** An owner that let go of the issue this long before it was closed still gets the closing. */
export const RELEASE_BEFORE_CLOSE_MS = 60 * 60_000;

export interface OrchestraHistory {
  /** False when older events were cut off, so counts are at least what is shown. */
  complete: boolean;
  /** When each orchestra first took an issue in the events, by key. */
  started: Map<string, { name: string; at: number }>;
  /** The issues whose latest event is a closing, with the names of the orchestras it counts for. */
  closings: Map<number, { at: number; owners: string[] }>;
}

export function orchestraHistory(events: readonly RepositoryIssueEvent[], complete = true): OrchestraHistory {
  const history: OrchestraHistory = { complete, started: new Map(), closings: new Map() };
  const issues = new Map<number, { owners: Map<string, string>; released: { name: string; at: number } | null }>();
  // The API promises no order; events in the same second follow their id.
  const ordered = events.map(event => ({ event, at: Date.parse(event.created_at), id: (event as { id?: number }).id ?? 0 }))
    .filter(item => Number.isFinite(item.at) && item.event.issue?.id !== undefined).sort((a, b) => a.at - b.at || a.id - b.id);
  for (const { event, at } of ordered) {
    const id = event.issue!.id;
    let issue = issues.get(id);
    if (!issue) issues.set(id, issue = { owners: new Map(), released: null });
    if (event.event === "closed") {
      const { released } = issue;
      history.closings.set(id, { at, owners: issue.owners.size ? [...issue.owners.values()]
        : released && at - released.at <= RELEASE_BEFORE_CLOSE_MS ? [released.name] : [] });
    } else if (event.event === "reopened") history.closings.delete(id);
    const name = typeof event.label?.name === "string" ? orchestraName(event.label.name) : null;
    if (name === null) continue;
    const key = orchestraKey(name);
    if (event.event === "labeled") {
      issue.owners.set(key, name); issue.released = null;
      if (!history.started.has(key)) history.started.set(key, { name, at });
    } else if (event.event === "unlabeled") { issue.owners.delete(key); issue.released = { name, at }; }
  }
  return history;
}

/**
 * The owners of a freshly synced closed issue (#544): its own labels, or those the board last saw on it.
 * Covers closings newer than the collected events.
 */
export function carriedOwners(issue: Issue, old: Issue | undefined): string[] | undefined {
  if (issue.state !== "closed" || !issue.closed_at) return undefined;
  const own = issueOrchestras(issue);
  if (own.length) return own;
  if (!old || (old.state === "closed" && old.closed_at !== issue.closed_at)) return undefined;
  const seen = issueOrchestras(old);
  return seen.length ? seen : old.state === "closed" ? old.closedOwners : undefined;
}

export interface OrchestraClosures {
  key: string;
  name: string;
  /** First seen taking an issue; NaN when its start is older than the history. */
  since: number;
  /** Latest closing; NaN without one. */
  last: number;
  /** Closed issues per repository. */
  repositories: Map<string, number>;
}

/** Combines the history with the board's newer issue states. Lanes without history are left out. */
export function orchestraClosures(lanes: readonly Lane[], histories: ReadonlyMap<string, OrchestraHistory>): Map<string, OrchestraClosures> {
  const result = new Map<string, OrchestraClosures>();
  const entry = (name: string) => {
    const key = orchestraKey(name);
    let found = result.get(key);
    if (!found) result.set(key, found = { key, name, since: NaN, last: NaN, repositories: new Map() });
    return found;
  };
  for (const lane of lanes) {
    const repository = lane.repo.full_name, history = histories.get(repository);
    if (!history) continue;
    for (const { name, at } of history.started.values()) {
      const orchestra = entry(name);
      if (!(orchestra.since <= at)) orchestra.since = at;
    }
    const closings = new Map(history.closings);
    for (const issue of lane.issues) {
      if (issue.pull_request) continue;
      const closed = issue.state === "closed" ? Date.parse(issue.closed_at ?? "") : NaN;
      if (isCoordination(issue) || !Number.isFinite(closed)) { closings.delete(issue.id); continue; }
      const known = closings.get(issue.id);
      // The event and the issue can differ by a second for the same closing.
      if (known?.owners.length && closed - known.at < 60_000) continue;
      closings.set(issue.id, { at: closed, owners: issue.closedOwners ?? issueOrchestras(issue) });
    }
    for (const { at, owners } of closings.values()) for (const name of owners) {
      const orchestra = entry(name);
      orchestra.repositories.set(repository, (orchestra.repositories.get(repository) ?? 0) + 1);
      if (!(orchestra.last >= at)) orchestra.last = at;
    }
  }
  return result;
}
