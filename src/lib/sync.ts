export const ACTIVE_SYNC_MS = 15_000;
/** Active-issue cadence while the tab is hidden; browsers throttle hidden timers to about this anyway. */
export const HIDDEN_ACTIVE_SYNC_MS = 60_000;
export const ACTIVE_RECONCILE_MS = 120_000;
export const IDLE_RECONCILE_MS = 300_000;
export const MAX_SYNC_BACKOFF_MS = 300_000;
export type SyncKind = "active" | "reconcile";

export function syncBackoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(MAX_SYNC_BACKOFF_MS, ACTIVE_SYNC_MS * 2 ** Math.min(failures - 1, 5));
}

export class RepositoryBackoff {
  private readonly failures = new Map<string, number>();
  private readonly retryAt = new Map<string, number>();

  constructor(
    private readonly backoffMs: (failures: number) => number = syncBackoffMs,
    private readonly now: () => number = Date.now,
  ) {}

  isBackingOff(name: string, now = this.now()): boolean {
    const at = this.retryAt.get(name);
    return at !== undefined && now < at;
  }

  isDue(name: string, now = this.now()): boolean {
    const at = this.retryAt.get(name);
    return at !== undefined && now >= at;
  }

  recordFailure(name: string, now = this.now()): number {
    const count = (this.failures.get(name) || 0) + 1;
    this.failures.set(name, count);
    const delay = this.backoffMs(count);
    const until = now + delay;
    this.retryAt.set(name, until);
    return until;
  }

  recordSuccess(name: string): void {
    this.failures.delete(name);
    this.retryAt.delete(name);
  }

  retryTime(name: string): number | undefined {
    return this.retryAt.get(name);
  }

  failureCount(name: string): number {
    return this.failures.get(name) || 0;
  }

  shouldSync(name: string, options: { hasActive: boolean; reconcile: boolean; manual?: boolean }, now = this.now()): boolean {
    if (options.manual) return true;
    if (this.isBackingOff(name, now)) return false;
    if (options.reconcile) return true;
    if (options.hasActive) return true;
    if (this.isDue(name, now)) return true;
    return false;
  }

  retain(names: readonly string[]): void {
    const keep = new Set(names);
    for (const key of this.failures.keys()) {
      if (!keep.has(key)) {
        this.failures.delete(key);
        this.retryAt.delete(key);
      }
    }
  }

  clear(): void {
    this.failures.clear();
    this.retryAt.clear();
  }
}

export interface IssueSyncOptions {
  /** Read live state: authenticated, not editing and online (hidden tabs keep syncing at a slower cadence). */
  canSync(): boolean;
  /** True while the tab is hidden: active issues then sync every HIDDEN_ACTIVE_SYNC_MS, and a return shortly after a success needs no extra reconcile. */
  hidden?(): boolean;
  hasActiveIssues(): boolean;
  /** Refresh only currently active issue IDs, including their current state and labels. */
  refreshActive(): Promise<boolean | void> | boolean | void;
  /** Incremental repository reconciliation, or a safe full fallback. */
  reconcile(): Promise<boolean | void> | boolean | void;
  /** Report failures without clearing lane warnings or existing data. */
  onError?(error: unknown, kind: SyncKind): void;
  onSuccess?(kind: SyncKind): void;
  /** Optional server-provided delay (e.g. parsed Retry-After), in milliseconds. */
  retryAfterMs?(error: unknown): number | undefined;
  now?(): number;
  /** Tests can supply independent event targets; browser defaults listen on window/document. */
  windowEvents?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  documentEvents?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
}

/** A single-flight scheduler. All callbacks read current app state rather than captured refs. */
export function createIssueSync(options: IssueSyncOptions) {
  const now = options.now || Date.now;
  const windowEvents = options.windowEvents || (typeof window !== "undefined" ? window : undefined);
  const documentEvents = options.documentEvents || (typeof document !== "undefined" ? document : undefined);
  let started = false;
  let busy = false;
  let epoch = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let nextActive = 0;
  let lastReconcile = Number.NEGATIVE_INFINITY;
  let requestedReconcile = true;
  let retryAt = 0;
  let failures = 0;
  let previouslyAllowed = false;
  let serverRateLimitUntil = 0;
  let lastSuccess = Number.NEGATIVE_INFINITY;

  async function tick() {
    if (!started) return;
    const allowed = options.canSync();
    if (allowed && !previouslyAllowed) requestedReconcile = true;
    previouslyAllowed = allowed;
    if (!allowed || busy || now() < retryAt) return;
    const active = options.hasActiveIssues();
    const reconcileDue = requestedReconcile || now() >= lastReconcile + (active ? ACTIVE_RECONCILE_MS : IDLE_RECONCILE_MS);
    const kind: SyncKind | undefined = reconcileDue ? "reconcile" : active && now() >= nextActive ? "active" : undefined;
    if (!kind) return;
    const runEpoch = epoch;
    if (kind === "reconcile") requestedReconcile = false;
    busy = true;
    try {
      const result = await (kind === "reconcile" ? options.reconcile() : options.refreshActive());
      if (!started || runEpoch !== epoch) return;
      if (result === false) {
        if (kind === "reconcile") requestedReconcile = true;
        return;
      }
      failures = 0;
      retryAt = 0;
      serverRateLimitUntil = 0;
      lastSuccess = now();
      nextActive = now() + (options.hidden?.() ? HIDDEN_ACTIVE_SYNC_MS : ACTIVE_SYNC_MS);
      if (kind === "reconcile") lastReconcile = now();
      options.onSuccess?.(kind);
    } catch (error) {
      if (!started || runEpoch !== epoch) return;
      if (kind === "reconcile") requestedReconcile = true;
      failures++;
      const serverDelay = options.retryAfterMs?.(error);
      const currentTime = now();
      if (serverDelay !== undefined && Number.isFinite(serverDelay) && serverDelay > 0) {
        serverRateLimitUntil = currentTime + serverDelay;
      }
      const backoff = syncBackoffMs(failures);
      // Never retry before a valid server-specified limit, even when it exceeds our own cap.
      retryAt = currentTime + Math.max(backoff, serverDelay !== undefined && Number.isFinite(serverDelay) ? Math.max(0, serverDelay) : 0);
      options.onError?.(error, kind);
    } finally {
      busy = false;
    }
  }
  /** `soft` wakes (focus, visibility) skip the forced reconcile after a recent success without failures. */
  function wakeUp(soft: boolean) {
    if (!started) return;
    const currentTime = now();
    const recent = soft && failures === 0 && currentTime - lastSuccess < HIDDEN_ACTIVE_SYNC_MS;
    if (!recent) requestedReconcile = true;
    // Becoming visible restores the visible active cadence instead of waiting out the hidden one.
    if (!options.hidden?.()) nextActive = Math.min(nextActive, lastSuccess + ACTIVE_SYNC_MS);
    // Waking clears transient client failure backoff (e.g. from sleep or offline)
    // while strictly respecting genuine server rate limits.
    if (currentTime >= serverRateLimitUntil) {
      retryAt = 0;
      failures = 0;
    } else {
      retryAt = serverRateLimitUntil;
    }
    void tick();
  }
  const wake = () => wakeUp(false);
  const softWake = () => wakeUp(true);
  /** An ordinary load also fires `pageshow`; only a back/forward cache restore needs a resync. */
  function restored(event: Event) {
    if ((event as PageTransitionEvent).persisted) wake();
  }
  function start() {
    if (started) return;
    started = true;
    epoch++;
    requestedReconcile = true;
    previouslyAllowed = false;
    retryAt = 0;
    failures = 0;
    lastReconcile = Number.NEGATIVE_INFINITY;
    windowEvents?.addEventListener("focus", softWake);
    windowEvents?.addEventListener("online", wake);
    // A page restored from the back/forward cache or unfrozen also resyncs (#434).
    windowEvents?.addEventListener("pageshow", restored);
    documentEvents?.addEventListener("visibilitychange", softWake);
    documentEvents?.addEventListener("resume", wake);
    timer = setInterval(() => { void tick(); }, 1000);
    void tick();
  }
  function stop() {
    started = false;
    epoch++;
    clearInterval(timer);
    windowEvents?.removeEventListener("focus", softWake);
    windowEvents?.removeEventListener("online", wake);
    windowEvents?.removeEventListener("pageshow", restored);
    documentEvents?.removeEventListener("visibilitychange", softWake);
    documentEvents?.removeEventListener("resume", wake);
  }
  return { start, stop, wake, tick: () => tick() };
}

export class RefreshQueue {
  private refreshRequested = false;
  private fullRefreshRunning = false;
  private readonly requestedRepos = new Set<string>();

  isRefreshRequested(): boolean {
    return this.refreshRequested;
  }

  isFullRefreshRunning(): boolean {
    return this.fullRefreshRunning;
  }

  getRequestedRepos(): readonly string[] {
    return [...this.requestedRepos];
  }

  requestFullRefresh(): void {
    this.refreshRequested = true;
  }

  setRunning(options: { incremental?: boolean; only?: readonly string[] }): void {
    this.refreshRequested = false;
    if (!options.only && !options.incremental) {
      this.requestedRepos.clear();
    }
    this.fullRefreshRunning = !options.incremental && !options.only;
  }

  checkBusy(busy: boolean, options: { replacePending?: boolean; manual?: boolean; only?: readonly string[] }): boolean {
    if (!busy || options.replacePending) {
      return false;
    }
    if (options.manual && options.only) {
      if (!this.fullRefreshRunning) options.only.forEach(name => this.requestedRepos.add(name));
    } else if (options.manual && !this.fullRefreshRunning) {
      this.refreshRequested = true;
    }
    return true;
  }

  applyRules(busy: boolean): boolean {
    if (busy) {
      this.refreshRequested = true;
      return true;
    }
    return false;
  }

  onComplete(options: {
    runFullRefresh: () => void | Promise<unknown>;
    runTargetedRefresh: (repos: readonly string[]) => void | Promise<unknown>;
    onIdle?: () => void | Promise<unknown>;
  }): void {
    this.fullRefreshRunning = false;
    if (this.refreshRequested) {
      this.refreshRequested = false;
      this.requestedRepos.clear();
      void options.runFullRefresh();
    } else if (this.requestedRepos.size > 0) {
      const only = [...this.requestedRepos];
      this.requestedRepos.clear();
      void options.runTargetedRefresh(only);
    } else {
      void options.onIdle?.();
    }
  }

  clear(): void {
    this.refreshRequested = false;
    this.fullRefreshRunning = false;
    this.requestedRepos.clear();
  }
}
