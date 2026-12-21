import { computed, onMounted, onUnmounted, reactive, ref, toRefs } from "vue";
import {
  fetchPublishedReleaseNotes,
  updateSummary as summarizeUpdate,
  type PublishedReleaseNotes,
  type NoteLanguage,
} from "../lib/release-notes";

type DeferralStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
interface UpdateEnvironment {
  serviceWorker: ServiceWorkerContainer;
  events: Pick<Window, "addEventListener" | "removeEventListener">;
  appUrl: string;
  online(): boolean;
  reload(): void;
  /** Injectable clock (epoch ms) for countdowns and the local-midnight deferral. */
  now?(): number;
  /** Optional page visibility; a visible tab checks for updates on `visibilitychange`. */
  hidden?(): boolean;
  /** Pause automatic installation while a dialog is being used. */
  blocked?(): boolean;
  /** Receives `visibilitychange` (the document in browsers). */
  visibility?: Pick<Document, "addEventListener" | "removeEventListener">;
  /** Non-private persistence for "Not now", shared by this origin's tabs. */
  storage?: DeferralStorage | null;
  /** Injectable fetcher for published release notes. */
  fetchNotes?(): Promise<PublishedReleaseNotes | null>;
  /** Installed build metadata for computing newer version. Defaults to __BUILD_INFO__. */
  installedBuild?: { builtAt: string | null; commit: string | null } | null;
  /** Localized note language getter. Defaults to "sv". */
  language?(): NoteLanguage;
  /** Optional callback invoked when published release notes are fetched. */
  onNotesFetched?(notes: PublishedReleaseNotes | null): void;
}
export const UPDATE_DEFERRAL_KEY = "issueflow-update-deferred";
const COUNTDOWN_SECONDS = 10;
const RELOAD_ERROR = "Det gick inte att ladda om sidan. Försök igen.";
/** Start of the next calendar day in the runtime's local time zone (DST-safe). */
export function nextLocalMidnight(now: number): number {
  const date = new Date(now);
  date.setHours(24, 0, 0, 0);
  return date.getTime();
}
/** Exported separately so browser lifecycle and timing can be tested without a DOM. */
export function createAppUpdateController(environment: UpdateEnvironment) {
  const state = reactive({
    available: false,
    checked: false,
    checking: false,
    seconds: COUNTDOWN_SECONDS,
    applying: false,
    error: "",
    /** "Not now" was chosen today: no automatic prompt or installation until local midnight. */
    deferred: false,
    /** The update prompt is counting down to an automatic installation. */
    counting: false,
    notes: null as PublishedReleaseNotes | null,
  });
  const installedBuild = environment.installedBuild !== undefined
    ? environment.installedBuild
    : (typeof __BUILD_INFO__ !== "undefined" ? __BUILD_INFO__ : null);
  const newerBuild = computed(() => {
    const build = state.notes?.build;
    return build && (!installedBuild?.commit || build.commit !== installedBuild.commit) ? build : null;
  });
  const availableVersion = computed(() => (state.available ? newerBuild.value : null));
  const summary = computed(() => {
    const lang = environment.language?.() ?? "sv";
    return summarizeUpdate(availableVersion.value ? state.notes?.delta : null, lang);
  });
  const now = environment.now ?? (() => Date.now());
  const blocked = environment.blocked ?? (() => false);
  const storage = environment.storage ?? null;
  const sw = environment.serviceWorker;
  let active = false;
  let hadController = Boolean(sw.controller);
  let loadedController = sw.controller;
  let registration: ServiceWorkerRegistration | undefined;
  let waiting: ServiceWorker | null = null;
  let deadline: number | undefined;
  let deferredUntil: number | null = null;
  let installWhenOnline = false;
  let activationTimeout: ReturnType<typeof setTimeout> | undefined;
  let reloadTimeout: ReturnType<typeof setTimeout> | undefined;
  let checkTimeout: ReturnType<typeof setTimeout> | undefined;
  let claimFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let checkTimer: ReturnType<typeof setInterval> | undefined;
  let reloading = false;
  let checking: Promise<void> | null = null;
  let activationTarget: ServiceWorker | null = null;
  let activationRequested = false;
  const claimRequested = new WeakSet<ServiceWorker>();
  const skipWaitingRequested = new WeakSet<ServiceWorker>();
  function clearClaimFallback() {
    clearTimeout(claimFallbackTimer);
    claimFallbackTimer = undefined;
  }
  function clearActivationTarget() {
    clearClaimFallback();
    activationTarget?.removeEventListener("statechange", maybeFinish);
    activationTarget = null;
  }
  /** registration.active may still be the old controlling worker, which is not an activated update. */
  function newWorkerActivated() {
    const current = registration?.active;
    return activationTarget?.state === "activated" ||
      (current?.state === "activated" && current !== loadedController);
  }
  function maybeFinish() {
    if (
      activationRequested &&
      sw.controller && sw.controller !== loadedController &&
      sw.controller.state === "activated"
    ) {
      clearClaimFallback();
      finish();
    } else if (activationRequested && activationTarget?.state === "installed" && !skipWaitingRequested.has(activationTarget)) {
      skipWaitingRequested.add(activationTarget);
      try { activationTarget.postMessage({ type: "SKIP_WAITING" }); }
      catch { activationFailed(); }
    } else if (activationRequested && activationTarget?.state === "activated" && !claimRequested.has(activationTarget)) {
      // Recover an active worker whose initial clients.claim failed or was delayed.
      claimRequested.add(activationTarget);
      try { activationTarget.postMessage({ type: "CLAIM_CLIENTS" }); } catch { /* The bounded retry remains available. */ }
      clearClaimFallback();
      claimFallbackTimer = setTimeout(() => {
        claimFallbackTimer = undefined;
        if (
          active &&
          activationRequested &&
          !reloading &&
          newWorkerActivated()
        ) {
          finish();
        }
      }, 1000);
    } else if (state.applying && activationTarget?.state === "redundant") {
      const replacement = registration?.waiting || registration?.active;
      if (replacement && replacement !== loadedController && replacement !== activationTarget && replacement.state !== "redundant") activate(replacement);
    }
  }
  function waitForActivation(target: ServiceWorker) {
    clearActivationTarget();
    activationTarget = target;
    target.addEventListener("statechange", maybeFinish);
    clearTimeout(activationTimeout);
    activationTimeout = setTimeout(() => {
      maybeFinish();
      if (activationRequested && !reloading) {
        if (newWorkerActivated()) {
          finish();
        } else {
          activationFailed();
        }
      }
    }, 60000);
    maybeFinish();
  }
  const installationListeners = new Map<ServiceWorker, () => void>();

  function validDeferral(until: unknown): until is number {
    const current = now();
    // Never reaches past the next local midnight, even after the clock was set back.
    return typeof until === "number" && until > current && until <= nextLocalMidnight(current);
  }
  /** undefined: storage is unavailable, so the in-memory deferral stays authoritative. */
  function storedDeferral(): number | null | undefined {
    if (!storage) return undefined;
    let raw: string | null;
    try {
      raw = storage.getItem(UPDATE_DEFERRAL_KEY);
    } catch {
      return undefined;
    }
    if (!raw) return null;
    let record: { until?: unknown } | null = null;
    try { record = JSON.parse(raw); } catch { /* Corrupt records are discarded below. */ }
    if (validDeferral(record?.until)) return record.until;
    clearStoredDeferral();
    return null;
  }
  function clearStoredDeferral() {
    try { storage?.removeItem(UPDATE_DEFERRAL_KEY); } catch { /* Ignored like an absent record. */ }
  }
  function refreshDeferral() {
    const stored = storedDeferral();
    if (stored !== undefined) deferredUntil = stored;
    if (deferredUntil !== null && !validDeferral(deferredUntil)) deferredUntil = null;
    const previouslyDeferred = state.deferred;
    state.deferred = deferredUntil !== null;
    if (previouslyDeferred && !state.deferred && state.available) {
      void refreshNotes();
    }
  }
  /** Every tab counts down; an open dialog pauses and restarts the full interval. */
  function schedule() {
    if (state.available && !state.applying && !state.deferred && !state.error && !blocked()) {
      if (!deadline) {
        state.seconds = COUNTDOWN_SECONDS;
        deadline = now() + COUNTDOWN_SECONDS * 1000;
      }
    } else {
      deadline = undefined;
    }
    state.counting = Boolean(deadline);
  }
  /** "Not now": postpone the automatic prompt to the next local calendar day. */
  function defer() {
    if (!active || !state.available || state.applying) return;
    deferredUntil = nextLocalMidnight(now());
    try {
      storage?.setItem(UPDATE_DEFERRAL_KEY, JSON.stringify({ until: deferredUntil }));
    } catch { /* The in-memory deferral still covers this page. */ }
    state.deferred = true;
    state.error = "";
    installWhenOnline = false;
    schedule();
  }
  let currentFetch: Promise<PublishedReleaseNotes | null> | null = null;
  let nextFetchQueued = false;
  let queuedPromise: Promise<PublishedReleaseNotes | null> | null = null;
  let queuedResolve: ((val: PublishedReleaseNotes | null) => void) | null = null;

  async function performFetch(): Promise<PublishedReleaseNotes | null> {
    const fetcher = environment.fetchNotes ?? (() => fetchPublishedReleaseNotes());
    try {
      const notes = await fetcher();
      if (!active) return null;
      if (notes) {
        state.notes = notes;
        environment.onNotesFetched?.(notes);
      }
      return notes;
    } catch {
      return null;
    }
  }

  function refreshNotes(): Promise<PublishedReleaseNotes | null> {
    if (!active) return Promise.resolve(null);
    if (currentFetch) {
      if (!queuedPromise) {
        queuedPromise = new Promise((resolve) => {
          queuedResolve = resolve;
        });
      }
      nextFetchQueued = true;
      return queuedPromise;
    }

    currentFetch = performFetch().finally(async () => {
      currentFetch = null;
      if (nextFetchQueued && active) {
        nextFetchQueued = false;
        const resolve = queuedResolve;
        queuedPromise = null;
        queuedResolve = null;
        const result = await refreshNotes();
        resolve?.(result);
      }
    });

    return currentFetch;
  }

  function offer(worker: ServiceWorker | null) {
    if (!active || state.applying) return;
    const replaced = Boolean(worker && waiting && worker !== waiting);
    if (worker) waiting = worker;
    if (!state.available) {
      state.available = true;
      state.checked = false;
      refreshDeferral();
      schedule();
      void refreshNotes();
      return;
    }
    if (replaced) {
      deadline = undefined;
      schedule();
      void refreshNotes();
    }
  }
  function finish() {
    if (!active || reloading) return;
    reloading = true;
    activationRequested = false;
    state.applying = true;
    state.error = "";
    // Installed: an old "Not now" must not suppress the prompt for a later version.
    deferredUntil = null;
    clearStoredDeferral();
    clearTimeout(activationTimeout);
    if (activationTarget) claimRequested.delete(activationTarget);
    clearActivationTarget();
    // A cancelled navigation leaves this page alive without a failure event.
    reloadTimeout = setTimeout(reloadFailed, 10_000);
    try { environment.reload(); }
    catch { reloadFailed(); }
  }
  function reloadFailed() {
    clearTimeout(reloadTimeout);
    reloading = false;
    state.applying = false;
    state.error = RELOAD_ERROR;
  }
  function activationFailed() {
    clearTimeout(activationTimeout);
    clearClaimFallback();
    // Keep observing late activation: a suspended tab may resume after the timeout.
    state.applying = false;
    state.error = "Uppdateringen kunde inte aktiveras. Försök igen.";
  }
  function activate(target: ServiceWorker) {
    waiting = target;
    waitForActivation(target);
  }
  function activationCandidate() {
    return [registration?.waiting, sw.controller !== loadedController ? sw.controller : null,
      registration?.active !== loadedController ? registration?.active : null, waiting, registration?.installing]
      .find((worker): worker is ServiceWorker => Boolean(worker && worker !== loadedController && worker.state !== "redundant"));
  }
  /** Explicit installation; also allowed while the automatic prompt is deferred. */
  function reloadNow() {
    apply(true);
  }
  function apply(explicit: boolean) {
    if (!active || !state.available || state.applying || reloading) return;
    deadline = undefined;
    state.counting = false;
    state.seconds = 0;
    if (!environment.online()) {
      // An explicit request resumes on reconnection; an automatic one restarts its countdown.
      installWhenOnline ||= explicit;
      state.error =
        "Du är offline. Uppdateringen fortsätter när anslutningen är tillbaka.";
      return;
    }
    installWhenOnline = false;
    state.error = "";
    state.applying = true;
    activationRequested = true;
    if (activationTarget) {
      claimRequested.delete(activationTarget);
      skipWaitingRequested.delete(activationTarget);
      clearActivationTarget();
    }
    // Another tab may already have activated the latest worker.
    const candidate = activationCandidate();
    if (candidate) activate(candidate);
    else void check().then(() => {
      if (!active || !state.applying || reloading || activationTarget) return;
      const found = activationCandidate();
      if (found) activate(found);
      else activationFailed();
    });
  }
  function controllerChanged() {
    if (!active || reloading) return;
    // A first installation may claim this tab, without representing a new app version.
    if (!hadController) {
      hadController = true;
      // An update can activate and claim an uncontrolled, hard-reloaded page
      // before its countdown ends. Keep recognizing it as newer than this page.
      if (!state.available && !activationRequested) {
        loadedController = sw.controller;
        watchInstalling();
        if (registration?.waiting) offer(registration.waiting);
        void check();
        return;
      }
    }
    if (sw.controller === loadedController) return;
    waiting = null;
    if (activationRequested) {
      if (sw.controller && sw.controller !== loadedController) waitForActivation(sw.controller);
      else maybeFinish();
    } else {
      offer(null);
      void refreshNotes();
    }
  }
  function watchInstalling() {
    const worker = registration?.installing;
    if (!worker || installationListeners.has(worker)) return;
    state.checked = false;
    const changed = () => {
      // First installs activate themselves; updates have an older active worker,
      // including when a hard reload left this page without a controller.
      if (worker.state === "installed" && (hadController || (registration?.active && registration.active !== worker))) {
        if (state.applying) activate(registration?.waiting || worker);
        else offer(registration?.waiting || worker);
      }
    };
    installationListeners.set(worker, changed);
    worker.addEventListener("statechange", changed);
    changed();
  }
  /**
   * After a successful network update check, the running page is the latest version
   * when no newer worker is installing, waiting or already controlling this tab.
   * An uncontrolled page (hard reload, or a first visit before clients.claim) was
   * itself fetched from the network, so the active worker's version counts; a later
   * claim is handled by controllerChanged, which checks again.
   */
  function upToDate(found: ServiceWorkerRegistration) {
    if (found.installing || found.waiting) return false;
    if (!hadController) return Boolean(found.active);
    return Boolean(sw.controller) && sw.controller === loadedController;
  }
  function check(): Promise<void> {
    if (checking) return checking;
    if (!active || !environment.online()) { state.checked = false; return Promise.resolve(); }
    if (!hadController && sw.controller) {
      hadController = true;
      loadedController = sw.controller;
    }
    state.checking = true;
    checking = (async () => { try {
      // Share one deadline across both browser calls, including a check joined by apply().
      const timeout = new Promise<never>((_, reject) => {
        checkTimeout = setTimeout(() => reject(new Error("Update check timed out")), 60_000);
      });
      const found = await Promise.race([sw.getRegistration(environment.appUrl), timeout]);
      if (!active || !found) { state.checked = false; return; }
      if (registration !== found) {
        registration?.removeEventListener("updatefound", watchInstalling);
        registration = found;
        registration.addEventListener("updatefound", watchInstalling);
      }
      watchInstalling();
      if (registration.waiting) offer(registration.waiting);
      await Promise.race([registration.update(), timeout]);
      if (active && registration.waiting) offer(registration.waiting);
      if (active) state.checked = environment.online() && !state.available && upToDate(registration);
    } catch {
      state.checked = false;
      if (active && state.available && !state.applying && !state.error) {
        state.error =
          "Det gick inte att kontrollera uppdateringen. Försök igen.";
      }
    } })().finally(() => {
      clearTimeout(checkTimeout);
      checking = null;
      state.checking = false;
    });
    return checking;
  }
  function wentOffline() { state.checked = false; }
  function resumed() {
    refreshDeferral();
    // Refocusing a tab must not resume a reload that the user cancelled.
    if (state.available && !state.applying && !deadline && state.error !== RELOAD_ERROR && environment.online()) {
      state.error = "";
      if (installWhenOnline) apply(true);
    }
    schedule();
    void check();
  }
  function visibilityChanged() {
    refreshDeferral();
    schedule();
    // Returning to the tab corrects a status left unchecked by an earlier failure.
    if (!(environment.hidden?.() ?? false)) void check();
  }
  function storageChanged(event: Event) {
    const key = (event as StorageEvent).key;
    // A null key means another tab cleared all storage.
    if (key !== undefined && key !== null && key !== UPDATE_DEFERRAL_KEY) return;
    refreshDeferral();
    schedule();
  }
  function start() {
    if (active) return;
    active = true;
    if (!hadController && sw.controller) {
      hadController = true;
      loadedController = sw.controller;
    }
    sw.addEventListener("controllerchange", controllerChanged);
    environment.events.addEventListener("focus", resumed);
    environment.events.addEventListener("online", resumed);
    environment.events.addEventListener("offline", wentOffline);
    environment.events.addEventListener("storage", storageChanged);
    environment.visibility?.addEventListener("visibilitychange", visibilityChanged);
    refreshDeferral();
    tickTimer = setInterval(() => {
      if (state.deferred && (deferredUntil === null || now() >= deferredUntil)) {
        // Midnight passed: the deferred prompt returns without waiting for a check.
        refreshDeferral();
        schedule();
      }
      schedule();
      if (!deadline || !state.available || state.applying) return;
      state.seconds = Math.max(0, Math.ceil((deadline - now()) / 1000));
      if (state.seconds === 0) apply(false);
    }, 250);
    checkTimer = setInterval(() => {
      void check();
    }, 60_000);
    void check();
    // Registration is commonly created on window load, after the Vue app mounts.
    void sw.ready
      .then(() => {
        if (active) void check();
      })
      .catch(() => {});
  }
  function stop() {
    active = false;
    currentFetch = null;
    nextFetchQueued = false;
    queuedPromise = null;
    queuedResolve = null;
    clearInterval(tickTimer);
    clearInterval(checkTimer);
    clearTimeout(checkTimeout);
    clearTimeout(reloadTimeout);
    clearTimeout(activationTimeout);
    clearActivationTarget();
    sw.removeEventListener("controllerchange", controllerChanged);
    environment.events.removeEventListener("focus", resumed);
    environment.events.removeEventListener("online", resumed);
    environment.events.removeEventListener("offline", wentOffline);
    environment.events.removeEventListener("storage", storageChanged);
    environment.visibility?.removeEventListener("visibilitychange", visibilityChanged);
    registration?.removeEventListener("updatefound", watchInstalling);
    for (const [worker, listener] of installationListeners)
      worker.removeEventListener("statechange", listener);
    installationListeners.clear();
  }
  return {
    ...toRefs(state),
    version: availableVersion,
    availableVersion,
    summary,
    refreshNotes,
    reloadNow,
    defer,
    check,
    start,
    stop,
  };
}
export type AppUpdate = Pick<ReturnType<typeof createAppUpdateController>,
  "available" | "checked" | "checking" | "seconds" | "applying" | "error" | "deferred" | "counting" | "reloadNow" | "defer" | "check" | "version" | "availableVersion" | "summary" | "notes" | "refreshNotes">;

function browserStorage(): DeferralStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
/** Call once (App.vue) and share the result: each call registers its own controller. */
export function useAppUpdate(options?: {
  language?(): NoteLanguage;
  installedBuild?: { builtAt: string | null; commit: string | null } | null;
}): AppUpdate {
  const supported =
    typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const controller = supported
    ? createAppUpdateController({
        serviceWorker: navigator.serviceWorker,
        events: window,
        visibility: document,
        appUrl: new URL("./", document.baseURI).href,
        online: () => navigator.onLine,
        hidden: () => document.hidden,
        blocked: () => Boolean(document.querySelector('dialog[open], [role="dialog"]')),
        reload: () => window.location.reload(),
        storage: browserStorage(),
        fetchNotes: () => fetchPublishedReleaseNotes(),
        installedBuild: options?.installedBuild ?? (typeof __BUILD_INFO__ !== "undefined" ? __BUILD_INFO__ : null),
        language: options?.language,
      })
    : null;
  onMounted(() => controller?.start());
  onUnmounted(() => controller?.stop());
  return (
    controller || {
      ...toRefs(reactive({
        available: false, checked: false, checking: false, seconds: COUNTDOWN_SECONDS, applying: false, error: "", deferred: false, counting: false, notes: null as PublishedReleaseNotes | null,
      })),
      version: computed(() => null),
      availableVersion: computed(() => null),
      summary: computed(() => ""),
      reloadNow() {},
      defer() {},
      check: () => Promise.resolve(),
      refreshNotes: () => Promise.resolve(null),
    }
  );
}
