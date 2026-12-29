import { ref, shallowRef } from "vue";

/**
 * An answer from GitHub this old no longer says whether work is still in progress (#553). Well above
 * the one-minute cadence of a hidden tab, so boards that keep syncing never reach it.
 */
export const LANE_FRESH_MS = 2 * 60_000;
/** Whether an In progress issue with outdated data is being checked, or cannot be checked now. */
export type IssueCheck = "checking" | "stopped";

type Events = Pick<EventTarget, "addEventListener" | "removeEventListener">;
export interface LaneFreshnessOptions {
  /** Repositories that show In progress issues; others never need a check. */
  tracked: () => readonly string[];
  now?: () => number;
  offline?: () => boolean;
  windowEvents?: Events;
  documentEvents?: Events;
}

/** Knows which repositories' In progress issues must be checked before timeouts are judged (#553). */
export function createLaneFreshness(options: LaneFreshnessOptions) {
  const now = options.now || Date.now;
  const readOffline = options.offline || (() => typeof navigator !== "undefined" && navigator.onLine === false);
  const windowEvents = options.windowEvents || (typeof window !== "undefined" ? window : undefined);
  const documentEvents = options.documentEvents || (typeof document !== "undefined" ? document : undefined);
  const checkedAt = new Map<string, number>();
  /** Replaced, never mutated, and only when a repository enters or leaves it. */
  const unchecked = shallowRef<ReadonlySet<string>>(new Set());
  const offline = ref(readOffline());
  let timer: ReturnType<typeof setTimeout> | undefined;

  function update() {
    clearTimeout(timer);
    offline.value = readOffline();
    const current = now(), stale: string[] = [];
    let next = Infinity;
    for (const name of options.tracked()) {
      const at = checkedAt.get(name);
      if (at === undefined) continue; // Demo and public boards are not synced automatically.
      const age = current - at;
      // A device clock set back leaves the age unknown until the next answer.
      if (age < 0 || age >= LANE_FRESH_MS) stale.push(name);
      else next = Math.min(next, LANE_FRESH_MS - age);
    }
    if (Number.isFinite(next)) timer = setTimeout(update, next);
    if (stale.length !== unchecked.value.size || stale.some(name => !unchecked.value.has(name))) unchecked.value = new Set(stale);
  }
  /** `times`: when the shown data was requested from GitHub, per repository. */
  function checked(times: Iterable<readonly [string, number]>) {
    for (const [name, time] of times) checkedAt.set(name, time);
    update();
  }
  function clear() { checkedAt.clear(); update(); }
  // Returning to the page must mark old data before the timeouts and clocks that ran out meanwhile are drawn.
  const windowTypes = ["focus", "pageshow", "online", "offline"], documentTypes = ["visibilitychange", "resume"];
  for (const type of windowTypes) windowEvents?.addEventListener(type, update);
  for (const type of documentTypes) documentEvents?.addEventListener(type, update);
  function stop() {
    clearTimeout(timer);
    for (const type of windowTypes) windowEvents?.removeEventListener(type, update);
    for (const type of documentTypes) documentEvents?.removeEventListener(type, update);
  }
  return { unchecked, offline, checked, update, clear, stop };
}
