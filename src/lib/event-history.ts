/** Account-local diagnostic history. All persisted state belongs in encrypted settings. */
export const EVENT_HISTORY_LIMIT = 100;
const MESSAGE_LIMIT = 8000;
export type EventSeverity = "info" | "warning" | "error";
/** Board status of an issue event; structurally the same as IssueEventStatus (#490). */
export type EventStatus = "backlog" | "progress" | "integration" | "closed";
const EVENT_STATUSES: readonly string[] = ["backlog", "progress", "integration", "closed"];
/** `issue`, `from` and `to` are optional structured data of issue status events (#490); older events lack them. */
export type EventSignal = { source: string; severity: EventSeverity; message: string; repository?: string; recovery?: string; issue?: number; from?: EventStatus; to?: EventStatus };
export type AppEvent = Omit<EventSignal, "recovery"> & { id: number; timestamp: number; seen: boolean };
export type EventHistoryState = { entries: AppEvent[]; active: EventSignal[] };
export function emptyEventHistory(): EventHistoryState { return { entries: [], active: [] }; }
function signal(value: unknown): value is EventSignal {
  if (!value || typeof value !== "object") return false;
  const item = value as EventSignal;
  return typeof item.source === "string" && item.source.length <= 512 &&
    ["info", "warning", "error"].includes(item.severity) && typeof item.message === "string" && item.message.length > 0 &&
    item.message.length <= MESSAGE_LIMIT && (item.repository === undefined || typeof item.repository === "string") &&
    (item.recovery === undefined || typeof item.recovery === "string");
}
/** Keeps only valid optional structured fields so malformed saved data never breaks restore. */
function structured(item: EventSignal): Pick<EventSignal, "issue" | "from" | "to"> {
  const out: Pick<EventSignal, "issue" | "from" | "to"> = {};
  if (Number.isSafeInteger(item.issue) && item.issue! > 0) out.issue = item.issue;
  if (typeof item.from === "string" && EVENT_STATUSES.includes(item.from)) out.from = item.from;
  if (typeof item.to === "string" && EVENT_STATUSES.includes(item.to)) out.to = item.to;
  return out;
}
export function restoreEventHistory(value: unknown): EventHistoryState {
  if (!value || typeof value !== "object") return emptyEventHistory();
  const saved = value as EventHistoryState;
  const entries = Array.isArray(saved.entries) ? saved.entries.filter(item => signal(item) && Number.isSafeInteger(item.id) && item.id > 0 && Number.isFinite(item.timestamp) && Number.isFinite(new Date(item.timestamp).getTime()) && typeof item.seen === "boolean").slice(-EVENT_HISTORY_LIMIT) : [];
  const ids = new Set<number>();
  return {
    entries: entries.filter(item => !ids.has(item.id) && !!ids.add(item.id)).map(item => ({ source: item.source, severity: item.severity, message: item.message, repository: item.repository, ...structured(item), id: item.id, timestamp: item.timestamp, seen: item.seen })),
    active: Array.isArray(saved.active) ? saved.active.filter(signal) : [],
  };
}
/** Builds one info event for several sources that recovered with the same text in one reconcile (#434). */
export type RecoveryCombiner = (recovered: EventSignal[]) => EventSignal;
/** Identical active failures/notices add nothing; clearing a recoverable source adds one info event.
 * Sources that recover together with the same text form one event when `combine` is given (#434).
 * Removing a repository is not recovery: callers retain only sources still in their scope. */
export function reconcileEventHistory(state: EventHistoryState, signals: EventSignal[], now: number, scope?: Set<string>, foreground = false, combine?: RecoveryCombiner): EventHistoryState {
  const active = signals.map(item => ({ ...item, message: item.message.slice(0, MESSAGE_LIMIT) }));
  const previous = new Map(state.active.map(item => [item.source, item]));
  const current = new Map(active.map(item => [item.source, item]));
  const additions: EventSignal[] = [];
  for (const item of active) {
    const old = previous.get(item.source);
    if (!old || old.message !== item.message || old.severity !== item.severity) additions.push(item);
  }
  const recovered = new Map<string, EventSignal[]>();
  for (const old of state.active) {
    if (old.recovery && !current.has(old.source) && (!scope || scope.has(old.source))) {
      recovered.set(old.recovery, [...recovered.get(old.recovery) || [], old]);
    }
  }
  for (const [message, group] of recovered) {
    if (combine && group.length > 1) additions.push({ ...combine(group), severity: "info" });
    else additions.push(...group.map(old => ({ source: old.source, severity: "info" as const, repository: old.repository, message })));
  }
  return appendEvents({ ...state, active }, additions, now, foreground);
}
/** Foreground information stays in the timeline without creating a notification. */
export function appendEvents(state: EventHistoryState, additions: EventSignal[], now: number, foreground: boolean): EventHistoryState {
  if (!additions.length) return state;
  let id = Math.max(0, ...state.entries.map(item => item.id));
  const entries = [...state.entries, ...additions.map(({ recovery: _, ...item }) => ({ ...item, message: item.message.slice(0, MESSAGE_LIMIT), id: ++id, timestamp: now, seen: foreground && item.severity === "info" }))].slice(-EVENT_HISTORY_LIMIT);
  return { ...state, entries };
}
export function unseenSeverity(entries: AppEvent[]): EventSeverity | null {
  const unseen = entries.filter(item => !item.seen);
  return unseen.some(item => item.severity === "error") ? "error" : unseen.some(item => item.severity === "warning") ? "warning" : unseen.length ? "info" : null;
}
/** Only the snapshot rendered by the user is acknowledged; later arrivals remain unseen. */
export function seeEvents(state: EventHistoryState, ids: number[]): EventHistoryState {
  const viewed = new Set(ids);
  return { ...state, entries: state.entries.map(item => viewed.has(item.id) ? { ...item, seen: true } : item) };
}

export type EventCategory = "status" | "sync" | "recovery" | "update" | "cache" | "notification" | "timer" | "other";
export type EventStatusKind = "started" | "integration" | "closed" | "reopened" | "returned" | "changed";
/** Display kind: the colour-coding key. Status events carry their transition, others their category. */
export type EventKind = EventStatusKind | Exclude<EventCategory, "status">;
export const EVENT_CATEGORIES: readonly EventCategory[] = ["status", "sync", "recovery", "update", "cache", "notification", "timer", "other"];
type Classifiable = { source: string; severity: EventSeverity; message: string; from?: EventStatus; to?: EventStatus };
// Status labels as written into messages by either language (#490), for events saved before from/to existed.
const STATUS_LABELS: Record<string, EventStatus> = {
  backlog: "backlog", pågående: "progress", "in progress": "progress", "väntar på integration": "integration",
  "awaiting integration": "integration", stängda: "closed", closed: "closed",
};
/** From/to of an issue event: the structured fields, else the `· from → to` tail of an older message. */
export function eventTransition(event: Classifiable): { from: EventStatus; to: EventStatus } | null {
  if (event.from && event.to) return { from: event.from, to: event.to };
  const match = /·\s*([^·→]+?)\s*→\s*([^·→]+?)\s*$/.exec(event.message);
  const from = match && STATUS_LABELS[match[1]!.toLowerCase()], to = match && STATUS_LABELS[match[2]!.toLowerCase()];
  return from && to ? { from, to } : null;
}
/** Issue reference of a status event; older events yield it from the `#N:` message prefix. */
export function eventIssue(event: Classifiable & { repository?: string; issue?: number }): { repository: string; number: number } | null {
  if (!event.source.startsWith("issue:") || !event.repository) return null;
  const number = event.issue ?? Number(/^#(\d+):/.exec(event.message)?.[1]);
  return Number.isSafeInteger(number) && number > 0 ? { repository: event.repository, number } : null;
}
/** Derives the kind from `source` (and from → to for status changes); unknown sources are "other". */
export function classifyEvent(event: Classifiable): { category: EventCategory; kind: EventKind } {
  const source = event.source;
  if (source.startsWith("issue:")) {
    const move = eventTransition(event);
    const kind: EventStatusKind = !move ? "changed" : move.to === "closed" ? "closed" : move.from === "closed" ? "reopened"
      : move.to === "integration" ? "integration" : move.to === "progress" ? "started" : move.to === "backlog" ? "returned" : "changed";
    return { category: "status", kind };
  }
  const name = source.split(":")[0]!;
  if (name === "recovery" || (event.severity === "info" && ["repository", "sync", "app", "public-repository"].includes(name))) return { category: "recovery", kind: "recovery" };
  if (["repository", "sync", "app", "public-repository"].includes(name)) return { category: "sync", kind: "sync" };
  if (name === "update" || name === "cache" || name === "notification" || name === "timer") return { category: name, kind: name };
  return { category: "other", kind: "other" };
}
export type EventFilters = { severity: EventSeverity | ""; category: EventCategory | ""; repository: string; text: string };
export const noEventFilters = (): EventFilters => ({ severity: "", category: "", repository: "", text: "" });
export const eventFiltersActive = (filters: EventFilters) => !!(filters.severity || filters.category || filters.repository || filters.text.trim());
/** A combined recovery event names several projects, separated by ", ". */
export const eventRepositories = (event: { repository?: string }) => event.repository ? event.repository.split(", ").filter(Boolean) : [];
export function filterEvents<T extends Classifiable & { repository?: string }>(events: T[], filters: EventFilters): T[] {
  const text = filters.text.trim().toLowerCase();
  return events.filter(event => (!filters.severity || event.severity === filters.severity) &&
    (!filters.category || classifyEvent(event).category === filters.category) &&
    (!filters.repository || eventRepositories(event).includes(filters.repository)) &&
    (!text || event.message.toLowerCase().includes(text)));
}
