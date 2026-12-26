import type { RepositoryIssueEvent } from "./model";
import { orchestraHistory, type OrchestraHistory } from "./orchestra-closures";
import { rateLimitLow, type RateLimitInfo } from "./rate-limit";

/**
 * Loads the issue events behind the closed counts on the Orchestras page (#544), only while it is open.
 * Statistics collects the same events, but by default only for its first repository. Memory only.
 */
export interface OrchestraEventsClient {
  request<T>(path: string, options?: { store?: boolean }): Promise<{ data: T; next: string | null }>;
  retryAfterMs?(): number;
  rateLimit?(): RateLimitInfo | null;
}
export const ORCHESTRA_HISTORY_MS = 30 * 86_400_000;
export const ORCHESTRA_EVENTS_FRESH_MS = 5 * 60_000;
export const ORCHESTRA_EVENTS_RETRY_MS = 15 * 60_000;
export const ORCHESTRA_EVENTS_PAGES = 50;
const CONCURRENCY = 2;
const kinds = new Set(["closed", "reopened", "labeled", "unlabeled"]);
type StoredEvent = RepositoryIssueEvent & { id: number };
interface Entry { events: StoredEvent[]; complete: boolean; fetchedAt: number }

export class OrchestraEvents {
  private readonly entries = new Map<string, Entry>();
  private readonly failures = new Map<string, number>();
  private readonly running = new Set<string>();
  private disposed = false;
  constructor(private readonly client: OrchestraEventsClient, private readonly changed: (repository: string, history: OrchestraHistory) => void) {}
  dispose() { this.disposed = true; }

  /** Takes over events Statistics has collected, unless newer ones are held. */
  seed(repository: string, events: readonly RepositoryIssueEvent[], complete: boolean, fetchedAt: number) {
    const held = this.entries.get(repository);
    if (!this.running.has(repository) && (!held || held.fetchedAt < fetchedAt)) this.store(repository, { events: events as StoredEvent[], complete, fetchedAt });
  }
  private store(repository: string, entry: Entry) {
    if (this.disposed) return;
    this.entries.set(repository, entry);
    this.changed(repository, orchestraHistory(entry.events, entry.complete));
  }
  private blocked() { return this.disposed || !!this.client.retryAfterMs?.() || rateLimitLow(this.client.rateLimit?.()); }

  /** Loads what is missing or older than five minutes; resolves when every repository is settled. */
  async refresh(repositories: readonly string[], now = Date.now()): Promise<void> {
    const queue = repositories.filter(name => !this.running.has(name) && now - (this.entries.get(name)?.fetchedAt ?? -Infinity) >= ORCHESTRA_EVENTS_FRESH_MS &&
      now - (this.failures.get(name) ?? -Infinity) >= ORCHESTRA_EVENTS_RETRY_MS);
    for (const name of queue) this.running.add(name);
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        try { if (!this.blocked()) await this.load(name, now); }
        catch { this.failures.set(name, now); }
        finally { this.running.delete(name); }
      }
    }));
  }
  private async load(repository: string, now: number) {
    const since = now - ORCHESTRA_HISTORY_MS, held = this.entries.get(repository);
    const events = new Map((held?.events ?? []).map(event => [event.id, event])), known = new Set(events.keys());
    let next: string | null = `/repos/${repository}/issues/events?per_page=100`, reached = false;
    for (let page = 0; next && !reached && page < ORCHESTRA_EVENTS_PAGES; page++) {
      if (this.blocked()) return;
      const response: { data: (StoredEvent & { issue?: { id: number; pull_request?: unknown } })[]; next: string | null } = await this.client.request(next, { store: false });
      if (!Array.isArray(response.data)) throw new Error("Invalid events response");
      for (const event of response.data) if (event.issue && !event.issue.pull_request && kinds.has(event.event) && Date.parse(event.created_at) >= since)
        events.set(event.id, { id: event.id, event: event.event, created_at: event.created_at, issue: { id: event.issue.id }, ...(event.label ? { label: { name: event.label.name } } : {}) } as StoredEvent);
      // GitHub lists the newest first: stop at events already held, or when a whole page is too old.
      reached = response.data.some(event => known.has(event.id)) || response.data.every(event => Date.parse(event.created_at) < since);
      next = response.next;
    }
    const complete = (!next || reached) && (!known.size || !reached || held!.complete);
    this.failures.delete(repository);
    this.store(repository, { events: [...events.values()].filter(event => Date.parse(event.created_at) >= since), complete, fetchedAt: now });
  }
}
