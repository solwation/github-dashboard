<script setup lang="ts">
import { statisticsRepositoryCollapsed } from "./lib/statistics-preferences";
import { useLanguage } from "./lib/i18n";
import { boosterHost, requestBoosterToken } from "./lib/boosterai";
const booster = boosterHost();
// #534: inside BoosterAI the page is a pane's content, so a wide board scrolls the document (style.css).
if (booster) document.documentElement.dataset.host = "boosterai";
import { browserTimeZone } from "./lib/browser-time";
const accountTimeZone = browserTimeZone();
const { t, locale, preference, setLanguage } = useLanguage();
import { installTouchZoomGuard } from "./lib/touchZoomGuard";
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from "vue";
import {
  Activity,
  Bell,
  BellOff,
  CircleAlert,
  ArrowRight,
  ChevronDown,
  ExternalLink,
  EyeOff,
  Layers3,
  PanelLeft,
  LayoutDashboard,
  LogOut,
  Menu,
  Music,
  QrCode,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
} from "@lucide/vue";
import ProjectIcon from "./components/ProjectIcon.vue";
import LanguageSettings from "./components/LanguageSettings.vue";
import RepositoryActivity from "./components/RepositoryActivity.vue";
import { repositoryActivity } from "./lib/repository-activity";
import RepositorySection from "./components/RepositorySection.vue";
import BoardColumn from "./components/BoardColumn.vue";
import OrchestraCount from "./components/OrchestraCount.vue";
import OrchestrasView from "./components/OrchestrasView.vue";
import FullscreenHandle from "./components/FullscreenHandle.vue";
import ViewOptions from "./components/ViewOptions.vue";
import FullscreenToggle from "./components/FullscreenToggle.vue";
import { isOrchestrasHash, orchestraFromHash, progressOrchestras } from "./lib/orchestras";
import { OrchestraEvents } from "./lib/orchestra-events";
import type { OrchestraHistory } from "./lib/orchestra-closures";
import RepositoryHeading from "./components/RepositoryHeading.vue";
import RepositoryFilter from "./components/RepositoryFilter.vue";
import OverviewSummary from "./components/OverviewSummary.vue";
import EventHistory from "./components/EventHistory.vue";
import { emptyEventHistory, restoreEventHistory, reconcileEventHistory, seeEvents, appendEvents, unseenSeverity, type EventSignal } from "./lib/event-history";
import ColumnLimitField from "./components/ColumnLimitField.vue";
import { defaultColumnLimit, effectiveColumnLimit, restoreColumnLimits } from "./lib/column-limits";
import VersionUpdate from "./components/VersionUpdate.vue";
import UpdateDialog from "./components/UpdateDialog.vue";
import SidebarVersion from "./components/SidebarVersion.vue";
import ReleaseNotes from "./components/ReleaseNotes.vue";
import { bundledReleaseNotes, noteLanguage, notesSince, type ReleaseNoteDay } from "./lib/release-notes";
import { useAppUpdate } from "./composables/useAppUpdate";
import { PUBLIC_CONTENT_LIFETIME_MS, readPublicContent, writePublicContent, type PublicLaneSnapshot } from "./lib/public-content-cache";
import { PUBLIC_SETTINGS_ACCOUNT, publicRepositoryRecord, publicWorkspaceRemembered, rememberPublicWorkspace } from "./lib/public-workspace";
import { normalizeRepositoryOwnerDisplay, sidebarRepositoryDisplayName, type RepositoryOwnerDisplay } from "./lib/repository-display-name";
import { PROJECT_ICON_LIFETIME, ProjectIconQueue, restoreProjectIcon, type ProjectIconMetadata } from "./lib/project-icon";
import { CATALOG_PICKER_FRESH_MS, createCatalogRevalidation, mergeRepositoryCatalog } from "./lib/repository-catalog";
import { provideProjectIcons } from "./composables/useProjectIcon";
import { provideRepositoryDisplayNames } from "./composables/useRepositoryDisplayName";
import { provideIssueEstimates } from "./composables/useIssueEstimates";
import { setBoardVisible, untilNext, useNow } from "./composables/useNow";
import { boardNow, observeLaneTimes } from "./lib/clock";
import SidebarRepositories from "./components/SidebarRepositories.vue";
import { reconcileOrder, restoreLayout, moveProject } from "./lib/project-layout";
import { inactiveAfter, normalizeInactiveGraceMinutes, parseInactiveGraceMinutes, summarizeLanes } from "./lib/sidebar";
import { hideRepository, repositoryVisibility, restoreHiddenRepositories, showRepository, stepClickReveal, type RepositoryVisibility } from "./lib/repository-visibility";
import ExternalRepositoryForm from "./components/ExternalRepositoryForm.vue";
import { groupedLaneOrder, MAX_EXTERNAL_REPOSITORIES, mergeExternalRepositories, parseExternalRepositories } from "./lib/external-repositories";
import { TimeoutTracker, normalizeTimeoutSettings, parseTimeoutOverrunPercent, nextTimeout, timeoutBases, type TimeoutEntry } from "./lib/timeouts";
import { countUnreadActivity, ActivityTracker } from "./lib/activity";
import { IssueStateEventTracker, type IssueEventStatus } from "./lib/issue-state-events";
import { StatusSoundPlayer, StatusTransitionTracker } from "./lib/status-sounds";
import { createIssueSync, RefreshQueue, RepositoryBackoff } from "./lib/sync";
import { createBackgroundCheckScheduler } from "./lib/background-sync";
import { selectedLanes, RepositoryRequestQueue, RepositoryRequestCancelled } from "./lib/repository-selection";
import { shouldAdhocRefresh } from "./lib/adhoc-refresh";
import { sortRefreshTargets } from "./lib/refresh-priority";
import { isDataRefreshShortcut } from "./lib/refresh-shortcuts";
import { createSwipeHandler } from "./lib/touch-swipe";
import { matchesIssueFilters } from "./lib/issue-filter";
import { combinedItems, boardEntryKey } from "./lib/combined-board";
import { createBoardMoves } from "./lib/board-moves";
import { reconcileRepositoryColors } from "./lib/repository-color";
import LogoutDialog from "./components/LogoutDialog.vue";
import AccountSwitchDialog from "./components/AccountSwitchDialog.vue";
import MobileHandoff from "./components/MobileHandoff.vue";
import { restorePermissionAcknowledgements, reconcilePermissionAcknowledgements } from "./lib/permission-acknowledgements";
import type { PermissionReport } from "./lib/permissions";
import type { StatisticsPreferences } from "./lib/statistics";
const statisticsPreferences = ref<StatisticsPreferences>({});
const StatisticsView = defineAsyncComponent(() => import("./components/StatisticsView.vue"));
const ScanLogin = defineAsyncComponent(() => import("./components/ScanLogin.vue"));
import { saveToken, loadToken, clearToken, VaultError } from "./lib/vault";
import { loadSettings, saveSettings } from "./lib/settings-store";
import { readSnapshot, writeSnapshot, SYNCED_AT_PERSIST_MS, type ContentSnapshot } from "./lib/content-cache";
import { sameLaneContent, sameLaneList } from "./lib/lane-changes";
import { measureRender } from "./lib/startup-timing";
import { cacheFailureReason } from "./lib/cache-failure";
import { createPageSuspension, isTransientNetworkError } from "./lib/page-suspension";
import { createLaneFreshness, type IssueCheck } from "./lib/lane-freshness";
import { consumeHandoff, mergeHandoffPreferences, parseHandoffPreferences, type HandoffPreferences, type HandoffSettings } from "./lib/handoff";
import BoardModeToggle from "./components/BoardModeToggle.vue";
import BoardGroupingToggle from "./components/BoardGroupingToggle.vue";
import { boardGroupingFrom, defaultBoardGrouping, type BoardGrouping } from "./lib/board-grouping";
import Github from "./components/GithubIcon.vue";
import InstallApp from "./components/InstallApp.vue";
import { provideSubIssues } from "./composables/useSubIssues";
import { fileLoaderKey, parseGitHubRepoFileUrl } from "./lib/comment-images";
import { GitHub, GitHubApiError } from "./lib/github";
import { PendingClosures, mergeVerified, verificationAllowed, withPendingClosures, type PendingClosure } from "./lib/pending-closures";
import { callback, login, oauthReady } from "./lib/auth";
import { demo } from "./lib/demo";
import { ClosureTracker, closureKey } from "./lib/closures";
import {
  notificationPermission,
  requestNotifications,
  notifyClosure,
  notifyTimeout,
  closeActiveNotifications,
} from "./lib/notifications";
import { parseIssueNavigationHash, issueDomId, type IssueNavigationTarget } from "./lib/issue-navigation";
import {
  activeWorkStart,
  column,
  deriveWorkStarts,
  isCoordination,
  sortedIssues,
  validColumnSort,
  type ColumnSort,
  workflow,
  type Lane,
  type Issue,
  type Repo,
  type RepositoryIssueEvent,
  type Rules,
} from "./lib/model";
// One update controller shared by the automatic prompt, the update dialog and the sidebar badge.
const installedBuild = __BUILD_INFO__;
const appUpdate = useAppUpdate({
  language: () => noteLanguage(locale.value),
  installedBuild,
});
const {
  available: updateAvailable, seconds: updateSeconds, counting: updateCounting,
  applying: updateApplying, error: updateError, deferred: updateDeferred,
  checked: updateChecked, checking: updateChecking,
  summary: updateSummary, availableVersion: availableBuild, notes: publishedNotes,
} = appUpdate;
const updateDialogOpen = ref(false);
const newNoteDays = computed(() =>
  availableBuild.value && publishedNotes.value ? notesSince(publishedNotes.value.days, installedBuild.builtAt) : []);
const sidebarVersion = ref<InstanceType<typeof SidebarVersion> | null>(null);
const mobileUpdateBadge = ref<HTMLButtonElement | null>(null);
function openUpdateDialog() {
  updateDialogOpen.value = true;
  void appUpdate.check();
  if (updateAvailable.value) void appUpdate.refreshNotes();
}
const releaseNotesOpen = ref(false);
const releaseNotesDays = ref<ReleaseNoteDay[]>(bundledReleaseNotes);
/** Without days the installed bundle's notes are shown; the update views pass what is new. */
function openReleaseNotes(days?: ReleaseNoteDay[]) {
  releaseNotesDays.value = days?.length ? days : bundledReleaseNotes;
  releaseNotesOpen.value = true;
}
function deferUpdate() {
  appUpdate.defer();
  // The prompt disappears; keep keyboard focus on the remaining update badge.
  void nextTick(() => sidebarVersion.value?.focusBadge() || mobileUpdateBadge.value?.focus());
}
const user = ref<{ login: string; avatar_url: string } | null>(null);
// Lanes and their issues are always replaced, never mutated in place, so a shallow ref avoids
// deep proxies over every cached issue at startup (#121).
const lanes = shallowRef<Lane[]>([]);
// Issues that left In progress but are not yet confirmed closed (#381): shown on the board only,
// never written into `lanes`, so the encrypted cache cannot keep a guessed state.
const pendingClosureEntries = shallowRef<readonly PendingClosure[]>([]);
const boardLanes = computed(() => withPendingClosures(lanes.value, pendingClosureEntries.value));
// #419: a sync arms the move animation; the pre-flush watcher reads old positions before the board re-renders.
const boardMoves = createBoardMoves({ rules: () => rules.value, nextTick });
watch(boardLanes, (next, previous) => boardMoves.update(previous, next), { flush: "pre" });
// A board restored from the cache mounts its repositories' cards a few per frame, so the
// first cards draw without one long main-thread task (#121).
const renderedLanes = ref(Number.POSITIVE_INFINITY);
let laneFrame = 0;
function renderLanesGradually() {
  cancelAnimationFrame(laneFrame);
  renderedLanes.value = 2;
  const step = () => {
    renderedLanes.value = renderedLanes.value + 1 >= lanes.value.length ? Number.POSITIVE_INFINITY : renderedLanes.value + 1;
    if (Number.isFinite(renderedLanes.value)) laneFrame = requestAnimationFrame(step);
  };
  laneFrame = requestAnimationFrame(step);
}
const repos = ref<Repo[]>([]);
const selected = ref<string[]>([]);
const repositoryColors = ref<Record<string, string>>({});
const projectOrder = ref<string[]>([]);
const collapsedRepos = ref<string[]>([]);
// "Hide inactive repositories" (#367): off by default so a quiet or new repository never vanishes unasked.
const hideInactiveRepos = ref(false);
// #430: minutes a repository without open work stays active after its last closed issue; 0 = at once.
const inactiveGraceMinutes = ref(normalizeInactiveGraceMinutes(undefined));
const inactiveGraceMs = computed(() => inactiveGraceMinutes.value * 60_000);
// Board visibility (#367): saved manual choices and this session's reveals of inactive repositories.
const hiddenRepos = ref<string[]>([]);
const revealedRepos = ref<string[]>([]);
// #467: the inactive repository the last sidebar click revealed; it hides again on the next activation.
const clickRevealedRepo = ref<string | null>(null);
// #533: the only repository on the board; the choices above are kept for "Show all".
const soloRepository = ref<string | null>(null);
const layoutAnnouncement = ref("");
/** Other people's public repositories: their own group, in their own order, below the account's projects. */
const externalRepos = ref<Repo[]>([]);
const externalNames = computed(() => new Set(externalRepos.value.map(repo => repo.full_name)));
const orderedLanes = computed(() => {
  const order = groupedLaneOrder(projectOrder.value, externalRepos.value.map(repo => repo.full_name), lanes.value.map(lane => lane.repo.full_name));
  const positions = new Map(order.map((name, index) => [name, index]));
  return [...boardLanes.value].sort((a, b) => positions.get(a.repo.full_name)! - positions.get(b.repo.full_name)!);
});
function reorderProject(source: string, target: string) {
  const names = orderedLanes.value.map(lane => lane.repo.full_name);
  if (!names.includes(source) || !names.includes(target) || source === target) return;
  if (externalNames.value.has(source) !== externalNames.value.has(target)) return; // Never between groups.
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (externalNames.value.has(source)) {
    const order = moveProject(externalRepos.value.map(repo => repo.full_name), source, target);
    externalRepos.value = order.map(name => externalRepos.value.find(repo => repo.full_name === name)!);
  } else projectOrder.value = moveProject(reconcileOrder(projectOrder.value, repos.value.length ? repos.value.map(repo => repo.full_name) : names), source, target);
  layoutAnnouncement.value = t("{name} flyttad till plats {position} av {total}", {
    name: source.split("/").pop()!, position: orderedLanes.value.findIndex(lane => lane.repo.full_name === source) + 1, total: names.length,
  });
  save();
  nextTick(() => {
    if (!focused?.isConnected) return;
    focused.focus({ preventScroll: true });
    focused.scrollIntoView({ block: "nearest" });
  });
}
function toggleCollapsed(name: string) {
  if (collapsedRepos.value.includes(name)) resetVisible(name);
  collapsedRepos.value = collapsedRepos.value.includes(name)
    ? collapsedRepos.value.filter(repo => repo !== name) : [...collapsedRepos.value, name];
  save();
}
function setHideInactiveRepos(value: boolean) {
  hideInactiveRepos.value = value;
  // A new choice applies to every inactive repository again; manual choices stay.
  revealedRepos.value = [];
  clickRevealedRepo.value = null;
  void save();
}
function setInactiveGraceMinutes(value: number) {
  const parsed = parseInactiveGraceMinutes(value);
  if (parsed === null) return;
  inactiveGraceMinutes.value = parsed;
  void save();
}
function visibilityState() {
  return { hidden: hiddenRepos.value, hideInactive: hideInactiveRepos.value, revealed: revealedRepos.value, now: inactivityNow.value, inactiveGraceMs: inactiveGraceMs.value, solo: activeSoloRepository.value };
}
function setRepositoryVisible(name: string, visible: boolean) {
  const next = (visible ? showRepository : hideRepository)(visibilityState(), name);
  hiddenRepos.value = next.hidden;
  revealedRepos.value = next.revealed;
  // An explicit choice replaces a click reveal (#467).
  if (clickRevealedRepo.value === name) clickRevealedRepo.value = null;
  // Showing or hiding one repository (Settings) also ends showing another alone (#533).
  soloRepository.value = null;
  if (!visible && selectedCombinedRepository.value === name) selectedCombinedRepository.value = null;
  layoutAnnouncement.value = t(visible ? "{name} visas i innehållsvyn" : "{name} dold i innehållsvyn", { name: name.split("/").pop()! });
  void save();
}
function hiddenFromBoard(name: string) {
  return (repositoryVisibilities.value[name] ?? "visible") !== "visible";
}
function toggleRepositoryVisibility(name: string) {
  setRepositoryVisible(name, hiddenFromBoard(name));
}
function setSoloRepository(name: string | null) {
  const previous = soloRepository.value;
  soloRepository.value = name;
  if (name) {
    if (selectedCombinedRepository.value !== name) selectedCombinedRepository.value = null;
    // Its issues are the point, so a collapsed section opens like after a sidebar click.
    collapsedRepos.value = collapsedRepos.value.filter(repo => repo !== name);
    layoutAnnouncement.value = t("Visar endast {name} i innehållsvyn", { name: name.split("/").pop()! });
  } else if (previous) layoutAnnouncement.value = t("{name} visas inte längre ensam i innehållsvyn", { name: previous.split("/").pop()! });
  void save();
}
function toggleSoloRepository(name: string) {
  setSoloRepository(activeSoloRepository.value === name ? null : name);
}
/** Explicit navigation to a hidden repository shows it (#367), alone while another one is alone (#533). */
function revealHiddenRepository(name: string) {
  if (activeSoloRepository.value) setSoloRepository(name);
  else setRepositoryVisible(name, true);
}
let highlightedRepositories: HTMLElement[] = [];
let repositoryHighlightTimer: ReturnType<typeof setTimeout> | undefined;
let repositoryNavigationTarget: string | null = null;
let repositoryNavigationRun = 0;
function clearRepositoryHighlight() {
  repositoryNavigationRun++;
  clearTimeout(repositoryHighlightTimer);
  repositoryHighlightTimer = undefined;
  for (const el of highlightedRepositories) el.classList.remove("repository-navigation-highlight");
  highlightedRepositories = [];
  repositoryNavigationTarget = null;
}
const focusedSidebarRepository = ref<string | null>(null);
// User selection outlives the navigation pulse, view changes and data refreshes.
const selectedCombinedRepository = ref<string | null>(null);
const statisticsNavigation = ref<{ name: string; toggle: boolean; sequence: number }>();
let sidebarNavigationSequence = 0;
const mobileSidebarOpen = ref(false);
const sidebarElement = ref<HTMLElement | null>(null);
function openMobileSidebar() { mobileSidebarOpen.value = true; }
function closeMobileSidebar() { mobileSidebarOpen.value = false; }
function toggleMobileSidebar() { mobileSidebarOpen.value = !mobileSidebarOpen.value; }
const swipeHandler = createSwipeHandler({
  isOpen: () => mobileSidebarOpen.value,
  onOpen: openMobileSidebar,
  onClose: closeMobileSidebar,
});
onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("touchstart", swipeHandler.onTouchStart, { passive: true });
    window.addEventListener("touchend", swipeHandler.onTouchEnd, { passive: true });
  }
});
onUnmounted(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("touchstart", swipeHandler.onTouchStart);
    window.removeEventListener("touchend", swipeHandler.onTouchEnd);
  }
});
watch(mobileSidebarOpen, async (open) => {
  if (open) {
    await nextTick();
    sidebarElement.value?.querySelector<HTMLElement>("a, button")?.focus();
  } else if (sidebarElement.value?.contains(document.activeElement)) {
    // Return focus to the top-bar opener when the drawer closes with focus inside it (#424).
    await nextTick();
    // In board full screen (#468) the top bar is hidden and the edge handle is the opener.
    document.querySelector<HTMLElement>(boardFullscreen.value ? ".board-fullscreen-handle" : ".mobile-drawer-opener")?.focus();
  }
});
const mobileBoardNavigatorOpen = ref(false);
const mobileNavigationRepository = ref("");
const mobileNavigationAnnouncement = ref("");
const mobileBoardNavigatorButton = ref<HTMLButtonElement | null>(null);
let boardNavigationHighlight: HTMLElement | null = null;
let boardNavigationTimer: ReturnType<typeof setTimeout> | undefined;
function closeMobileBoardNavigator(returnFocus = false) {
  mobileBoardNavigatorOpen.value = false;
  if (returnFocus) void nextTick(() => mobileBoardNavigatorButton.value?.focus());
}
function mobileStatusLabel(key: string) {
  return key === "progress" ? t("Pågående") : key === "closed" ? t("Stängda") : t("Backlog");
}
const mobileNavigationStatuses = computed(() => columns.value.map(col => {
  const lane = contentLanes.value.find(item => item.repo.full_name === mobileNavigationRepository.value) ?? contentLanes.value[0];
  const count = groupedByRepository.value
    ? (lane ? items(lane, col.key).length : 0)
    : combinedColumns.value[col.key]?.length ?? 0;
  return { key: col.key, label: mobileStatusLabel(col.key), count };
}));
async function navigateToBoardStatus(key: string) {
  const lane = contentLanes.value.find(item => item.repo.full_name === mobileNavigationRepository.value) ?? contentLanes.value[0];
  if (groupedByRepository.value && !lane) return;
  if (groupedByRepository.value && lane) {
    const laneIndex = contentLanes.value.findIndex(item => item.repo.full_name === lane.repo.full_name);
    if (laneIndex >= renderedLanes.value) renderedLanes.value = laneIndex + 1;
  }
  if (groupedByRepository.value && lane && collapsedRepos.value.includes(lane.repo.full_name)) {
    // Reveal the target without resetting its Show more limit.
    collapsedRepos.value = collapsedRepos.value.filter(name => name !== lane.repo.full_name);
    save();
  }
  closeMobileBoardNavigator();
  await nextTick();
  const targetId = groupedByRepository.value
    ? `board-${lane!.repo.id}-${key}`
    : `board-combined-${key}`;
  const target = document.getElementById(targetId);
  if (!target) return;
  clearTimeout(boardNavigationTimer);
  boardNavigationHighlight?.classList.remove("board-navigation-highlight");
  target.scrollIntoView({ block: "start" });
  target.focus({ preventScroll: true });
  target.classList.add("board-navigation-highlight");
  boardNavigationHighlight = target;
  boardNavigationTimer = setTimeout(() => {
    boardNavigationHighlight?.classList.remove("board-navigation-highlight");
    boardNavigationHighlight = null;
  }, 1400);
  mobileNavigationAnnouncement.value = groupedByRepository.value
    ? t("Visar {status} i {repository}", { status: mobileStatusLabel(key), repository: lane!.repo.full_name })
    : t("Visar {status} i alla repositories", { status: mobileStatusLabel(key) });
}
function activateSidebarRepository(name: string) {
  const repo = lanes.value.find(lane => lane.repo.full_name === name)?.repo;
  if (!repo) return;
  if (currentView.value === "orchestras") {
    orchestraRepository.value = orchestraRepository.value === name ? null : name;
    return;
  }
  let clickRevealed = false;
  if (currentView.value === "overview" && !activeSoloRepository.value) {
    // #467: a click-revealed inactive repository hides again on the next sidebar activation.
    const step = stepClickReveal(revealedRepos.value, clickRevealedRepo.value, name, repositoryVisibilities.value[name] === "inactive");
    revealedRepos.value = step.revealed;
    clickRevealedRepo.value = step.transient;
    if (step.rehidden) {
      if (selectedCombinedRepository.value === name) selectedCombinedRepository.value = null;
      focusedSidebarRepository.value = name;
      layoutAnnouncement.value = t("{name} dold i innehållsvyn", { name: name.split("/").pop()! });
      return;
    }
    clickRevealed = step.transient === name;
  }
  // A hidden repository is shown and expanded rather than toggled away (#367).
  const hidden = currentView.value === "overview" && hiddenFromBoard(name);
  if (hidden) revealHiddenRepository(name);
  else if (clickRevealed) layoutAnnouncement.value = t("{name} visas i innehållsvyn", { name: name.split("/").pop()! });
  const toggle = !hidden && !clickRevealed && (currentView.value === "overview" && !groupedByRepository.value
    ? selectedCombinedRepository.value === name : focusedSidebarRepository.value === name);
  focusedSidebarRepository.value = name;
  const hash = (currentView.value === "statistics" ? "#statistics-repo-" : "#repo-") + repo.id;
  // Explicit activation owns this navigation; a hashchange would also reveal collapsed content.
  if (window.location.hash !== hash) history.pushState(null, "", hash);
  if (currentView.value === "statistics") statisticsNavigation.value = { name, toggle, sequence: ++sidebarNavigationSequence };
  void revealRepository(name, toggle);
}
async function revealRepository(name: string, toggle = false) {
  clearRepositoryHighlight();
  const run = repositoryNavigationRun;
  const repo = lanes.value.find(lane => lane.repo.full_name === name)?.repo;
  if (!repo) return;
  const targetId = (currentView.value === "statistics" ? "statistics-repo-" : "repo-") + repo.id;
  repositoryNavigationTarget = targetId;
  if (currentView.value === "overview" && groupedByRepository.value && !(swimlanes.value && listMode.value) && (toggle || collapsedRepos.value.includes(name))) toggleCollapsed(name);
  if (currentView.value === "overview" && !groupedByRepository.value) {
    selectedCombinedRepository.value = toggle && selectedCombinedRepository.value === name ? null : name;
  }
  await nextTick();
  if (run !== repositoryNavigationRun) return;
  if (currentView.value === "overview" && !groupedByRepository.value) {
    if (selectedCombinedRepository.value !== name) return;
    const combinedBoard = document.querySelector<HTMLElement>(".combined-board");
    combinedBoard?.scrollIntoView({ block: "start" });
    const matchingElements = Array.from(
      document.querySelectorAll<HTMLElement>(".combined-board :is(.cards > .issue-card, .issue-rows > .issue-row)")
    ).filter(el => el.getAttribute("data-repository") === name);
    for (const el of matchingElements) {
      void el.offsetWidth;
      el.classList.add("repository-navigation-highlight");
    }
    highlightedRepositories = matchingElements;
    if (matchingElements.length) {
      repositoryHighlightTimer = setTimeout(clearRepositoryHighlight, 1200);
    }
    return;
  }
  const target = document.getElementById(targetId);
  if (!target) return;
  const controls = target.closest("details");
  if (controls) controls.open = toggle ? !controls.open : true;
  target.scrollIntoView({ block: "start" });
  // Flush removal of the previous outline so same-repository activation restarts its pulse.
  // #470: in Swimlanes List the target is only the column header; the whole column pulses.
  const column = target.matches(".swimlane-table-project")
    ? Array.from(target.closest(".swimlane-table")?.querySelectorAll<HTMLElement>("td.swimlane-table-cell") ?? [])
        .filter(cell => cell.getAttribute("data-repository") === name)
    : [];
  for (const el of [target, ...column]) {
    void el.offsetWidth;
    el.classList.add("repository-navigation-highlight");
  }
  highlightedRepositories = [target, ...column];
  repositoryHighlightTimer = setTimeout(clearRepositoryHighlight, 1200);
}
const rules = ref<Record<string, Rules>>({});
const editing = ref<string | null>(null);
const isDemo = ref(false);
const publicMode = ref(false);
const publicRepoInput = ref("");
const publicRepoBusy = ref(false);
const publicRepoError = ref("");
const isStatisticsHash = () => /^#statistics(?:-repo-\d+)?$/.test(window.location.hash);
const hashView = () => isStatisticsHash() ? "statistics" : isOrchestrasHash(window.location.hash) ? "orchestras" : "overview";
const currentView = ref(hashView());
/** The Orchestras page (#542): the orchestra its address names and the project it is limited to. */
const orchestraTarget = ref<{ name: string } | null>(null);
const orchestraRepository = ref<string | null>(null);
function followOrchestraHash() {
  const name = orchestraFromHash(window.location.hash);
  orchestraTarget.value = name === null ? null : { name };
}
followOrchestraHash();
// Board and Orchestras time labels keep their own clocks and stop while Statistics is shown.
watch(currentView, view => setBoardVisible(view !== "statistics"), { immediate: true });
// Received GitHub timestamps keep board clocks from running behind GitHub (#375); a pre-flush
// watcher in the root runs before the cards render the new data.
watch(lanes, observeLaneTimes, { immediate: true });
async function navigateWorkspace() {
  const notified = parseIssueNavigationHash(window.location.hash);
  if (notified) {
    pendingIssueNavigation = notified;
    consumeIssueNavigation();
    return;
  }
  focusedSidebarRepository.value = null;
  statisticsNavigation.value = undefined;
  if (window.location.hash !== "#" + repositoryNavigationTarget) clearRepositoryHighlight();
  currentView.value = hashView();
  followOrchestraHash();
  await nextTick();
  if (currentView.value === "overview" && !groupedByRepository.value) {
    const match = window.location.hash.match(/^#repo-(\d+)$/);
    if (match) {
      const repoId = Number(match[1]);
      const repo = lanes.value.find(lane => lane.repo.id === repoId)?.repo;
      if (repo) {
        void revealRepository(repo.full_name);
        return;
      }
    }
  }
  const target = document.getElementById(window.location.hash.slice(1));
  const repositoryControls = target?.closest("details");
  if (repositoryControls) repositoryControls.open = true;
  target?.scrollIntoView({ block: "start" });
  if (target?.tagName === "MAIN") target.focus({ preventScroll: true });
}
const busy = ref(false);
// A manual refresh requested during a partial background sync runs right after it, instead of
// being dropped. A full refresh already in flight satisfies it.
const refreshQueue = new RefreshQueue();
watch(busy, (running) => {
  if (running) return;
  refreshQueue.onComplete({
    runFullRefresh: () => refresh(false, false, true),
    runTargetedRefresh: (only) => refresh(false, false, true, false, only),
    onIdle: () => sync.tick(),
  });
});
const error = ref("");
const refreshed = ref<number | null>(null);
const statusTime = (time: number) => new Date(time).toLocaleTimeString(locale.value, { hour: "2-digit", minute: "2-digit" });
const showingCache = ref(false);
const cacheWarning = ref("");
/** What the last successful encrypted write contained, by identity: lanes are replaced, never mutated. */
let persisted: { run: number; token: string; user: object; repos: Repo[]; lanes: Lane[]; syncedAt: number } | null = null;
let persistWaiting: Promise<void> | null = null;
let persistWaitingChangedOnly = true;
let persistTail: Promise<void> = Promise.resolve();
/**
 * Writes the encrypted content cache. `changedOnly` (background syncs) skips the write when the
 * board, repositories and identity are the ones already stored and only `syncedAt` moved by less
 * than SYNCED_AT_PERSIST_MS (#122). Calls made while a write is running coalesce into one
 * trailing write of the then-current state.
 */
function persistContent(changedOnly = false): Promise<void> {
  if (booster) return Promise.resolve();
  persistWaitingChangedOnly &&= changedOnly;
  if (persistWaiting) return persistWaiting;
  persistWaitingChangedOnly = changedOnly;
  const waiting = persistTail.then(() => {
    persistWaiting = null;
    const onlyChanged = persistWaitingChangedOnly;
    persistWaitingChangedOnly = true;
    return writeContent(onlyChanged);
  });
  persistWaiting = waiting;
  persistTail = waiting.catch(() => {});
  return waiting;
}
let publicSnapshots: PublicLaneSnapshot[] = [];
/** Hidden, frozen, offline or stalled windows; failures across them are not reported (#434). */
const pageSuspension = createPageSuspension();
onUnmounted(() => pageSuspension.stop());
/** A write the browser interrupted keeps the current warning; the next save retries it (#434). */
function cacheFailed(cause: unknown, started: number) {
  const reason = cacheFailureReason(cause, pageSuspension.interruptedSince(started));
  if (reason !== null) cacheWarning.value = reason;
}
async function writeContent(changedOnly: boolean) {
  const started = Date.now();
  if (publicMode.value) {
    const run = generation;
    try { await writePublicContent(publicSnapshots); if (run === generation) cacheWarning.value = ""; }
    catch (cause) { if (run === generation) cacheFailed(cause, started); }
    return;
  }
  if (!user.value || !sessionToken.value || !api || isDemo.value) return;
  const run = generation;
  const state = { run, token: sessionToken.value, user: user.value, repos: repos.value,
    lanes: lanes.value.filter(lane => !lane.loading), syncedAt: refreshed.value ?? 0 };
  if (changedOnly && persisted && persisted.run === run && persisted.token === state.token && persisted.user === state.user &&
    persisted.repos === state.repos && sameLaneList(persisted.lanes, state.lanes) &&
    Math.abs(state.syncedAt - persisted.syncedAt) < SYNCED_AT_PERSIST_MS) return;
  persisted = null;
  try {
    await writeSnapshot(state.token, { user: state.user, repos: state.repos, lanes: state.lanes,
      syncedAt: refreshed.value, responses: api.exportResponses() });
    if (run === generation) { cacheWarning.value = ""; persisted = state; }
  } catch (cause) { if (run === generation) cacheFailed(cause, started); }
}
const syncError = ref("");
const lastSynced = new Map<string, number>();
const lastFullSynced = new Map<string, number>();
const repoBackoff = new RepositoryBackoff();
/** In progress issues whose repository has not answered lately wait for a check before timeouts (#553). */
const laneFreshness = createLaneFreshness({
  tracked: () => lanes.value.filter(lane => !lane.loading && laneHasActiveIssues(lane)).map(lane => lane.repo.full_name),
});
onUnmounted(() => laneFreshness.stop());
function issueCheck(lane: Lane): IssueCheck | undefined {
  const name = lane.repo.full_name;
  if (!laneFreshness.unchecked.value.has(name)) return undefined;
  return syncingRepos.value.has(name) || !(laneFreshness.offline.value || syncError.value || lane.error) ? "checking" : "stopped";
}
/**
 * Per-repository sync status for the repository headers (#146). Kept outside the cached lanes, so a
 * new timestamp never rewrites the content cache or the lane objects; both refs are replaced, never
 * mutated, and the time only changes when its displayed minute does (#120).
 */
const syncingRepos = shallowRef<ReadonlySet<string>>(new Set());
const repoSyncedAt = shallowRef<Readonly<Record<string, number>>>({});
// Balanced per request, so a cancelled older run never stops a newer run's indicator.
const syncingCounts = new Map<string, number>();
function markSyncing(name: string, delta: 1 | -1) {
  const count = Math.max(0, (syncingCounts.get(name) || 0) + delta);
  if (count) syncingCounts.set(name, count); else syncingCounts.delete(name);
  if (syncingRepos.value.has(name) === count > 0) return;
  syncingRepos.value = new Set(syncingCounts.keys());
}
function markSynced(names: readonly string[], time: number) {
  const minute = (value: number) => Math.floor(value / 60000);
  const changed = names.filter(name => repoSyncedAt.value[name] === undefined || minute(repoSyncedAt.value[name]!) !== minute(time));
  if (changed.length) repoSyncedAt.value = { ...repoSyncedAt.value, ...Object.fromEntries(changed.map(name => [name, time])) };
}
const combinedSyncing = computed(() => lanes.value.some(lane => syncingRepos.value.has(lane.repo.full_name)));
/**
 * The header status is also a button (#149): one repository in split view, every repository on the
 * combined board, through the same manual refresh path as F5. A click while that status already
 * shows the spinner is ignored, and refresh() itself never starts a second parallel run.
 */
function refreshFromStatus(name?: string) {
  if ((!loggedIn.value && !publicMode.value) || isDemo.value || authBusy.value) return;
  if (name ? syncingRepos.value.has(name) : combinedSyncing.value) return;
  void loadProjectIcons(name ? [name] : selected.value);
  void refresh(false, false, true, false, name ? [name] : undefined);
}
/**
 * Ad-hoc refresh (#187): interest in a stale repository's sidebar entry refreshes just that one
 * through the manual per-repository path. Policy lives in lib/adhoc-refresh; every guard skips silently.
 */
const lastAdhoc = new Map<string, number>();
function refreshStaleRepository(name: string) {
  if (!api || !loggedIn.value || isDemo.value || authBusy.value || busy.value || restoring.value || !selected.value.includes(name)) return;
  const lane = lanes.value.find(entry => entry.repo.full_name === name);
  if (!lane || lane.loading || lane.error || syncingRepos.value.has(name)) return;
  const now = Date.now();
  if (!shouldAdhocRefresh({ now, lastSuccess: lastSynced.get(name), lastAttempt: lastAdhoc.get(name), inFlight: false,
    retryAfterMs: api.retryAfterMs(), remainingQuota: api.rateLimit()?.remaining })) return;
  lastAdhoc.set(name, now);
  void refresh(false, false, true, false, [name]).catch(() => {});
}
const query = ref("");
const issueSearch = ref<HTMLInputElement | null>(null);
const mobileToolsOpen = ref(false);
function openIssueSearch() {
  mobileToolsOpen.value = false;
  const focusSearch = () => nextTick(() => issueSearch.value?.focus());
  if (currentView.value !== "overview") {
    window.addEventListener("hashchange", focusSearch, { once: true });
    window.location.hash = "#overview";
  } else focusSearch();
}
const repositoryQueries = ref<Record<string, string>>({});
const repoQuery = ref("");
const picker = ref(false);
const tokenPanel = ref(false);
const tokenInput = ref("");
const hideCoordination = ref(true);
// Grouping (#390): split boards per repository, one combined board, or combined swimlanes.
const boardGrouping = ref<BoardGrouping>(defaultBoardGrouping);
/** Separate boards with their own headers, searches and sync controls. */
const splitByRepository = computed(() => boardGrouping.value === "split");
/** Split boards and swimlanes both place each repository's issues in its own area. */
const groupedByRepository = computed(() => boardGrouping.value !== "none");
const swimlanes = computed(() => boardGrouping.value === "swimlanes");
/** In progress grouped by orchestra (#541), together with any grouping per repository. */
const groupOrchestras = ref(false);
// Card/list choice (#127): one global choice for every repository and the combined board (#147).
const listMode = ref(false);
const combinedLimits = ref<Record<string, number>>({});
const pendingSelected = ref<string[]>([]);
watch(picker, (open) => {
  if (open) pendingSelected.value = [...selected.value];
  else pickerIcons.clear();
});
const visibleLimit = ref<Record<string, number>>({});
const columnLimit = ref(defaultColumnLimit);
const timeoutSettings = ref(normalizeTimeoutSettings({}));
const timeoutTracker = new TimeoutTracker();
const timedOut = ref<TimeoutEntry[]>([]);
function setTimeoutEnabled(enabled: boolean) {
  timeoutSettings.value = { ...timeoutSettings.value, timeoutEnabled: enabled };
  save();
}
function setTimeoutOverrunPercent(percent: number) {
  const parsed = parseTimeoutOverrunPercent(percent);
  if (parsed === null) return;
  timeoutSettings.value = { ...timeoutSettings.value, timeoutOverrunPercent: parsed };
  save();
}
function timeoutEstimateMs(repo: string, issue: Issue) {
  return timedOut.value.find(entry => entry.repo === repo && entry.issue.id === issue.id)?.estimatedMs;
}
function issueTimedOut(repo: string, issue: Issue) {
  if (laneFreshness.unchecked.value.has(repo)) return false;
  // Active working time only: an issue waiting for integration never times out (#392).
  const active = activeWorkStart(issue, rules.value[repo]);
  const started = active ? Date.parse(active) : NaN;
  if (!timeoutSettings.value.timeoutEnabled || issue.timerError || !Number.isFinite(started) || started > boardNow()) return false;
  return timedOut.value.some(entry => entry.repo === repo && entry.issue.id === issue.id &&
    entry.issue.startedAt === issue.startedAt && boardNow() - started > entry.estimatedMs * (1 + timeoutSettings.value.timeoutOverrunPercent / 100));
}
const repositoryColumnLimits = ref<Record<string, number>>({});
let issueNavigationHighlight: HTMLElement | null = null;
let issueNavigationTimer: ReturnType<typeof setTimeout> | undefined;
const parentNavigationRevision = ref(0);
// A request to open one issue's shared popup after it was revealed, e.g. from the event history (#490).
const openIssueRequest = ref<{ repository: string; number: number; revision: number } | null>(null);
let openIssueRevision = 0;
// Resolves true once the issue is highlighted; false when the board cannot show it (#288).
async function revealParentIssue(repository: string, number: number): Promise<boolean> {
  parentNavigationRevision.value++;
  const lane = lanes.value.find(item => item.repo.full_name.toLowerCase() === repository.toLowerCase());
  if (!lane) return false;
  const issue = lane.issues.find(item => item.number === number);
  if (!issue) return false;
  if (currentView.value !== "overview") {
    currentView.value = "overview";
    if (window.location.hash !== "#overview") history.pushState(null, "", "#overview");
  }
  const key = column(issue, rules.value[lane.repo.full_name] || {});
  const repositoryQuery = splitByRepository.value ? repositoryQueries.value[lane.repo.full_name] || "" : "";
  if (!matchesIssueFilters(issue, query.value, repositoryQuery)) {
    query.value = "";
    if (repositoryQueries.value[lane.repo.full_name]) repositoryQueries.value = { ...repositoryQueries.value, [lane.repo.full_name]: "" };
  }
  // Like a filter, a hidden repository yields to explicit navigation to one of its issues (#367).
  if (hiddenFromBoard(lane.repo.full_name)) revealHiddenRepository(lane.repo.full_name);
  if (groupedByRepository.value) {
    const laneIndex = contentLanes.value.findIndex(item => item.repo.full_name === lane.repo.full_name);
    if (laneIndex >= renderedLanes.value) renderedLanes.value = laneIndex + 1;
    collapsedRepos.value = collapsedRepos.value.filter(name => name !== lane.repo.full_name);
  }
  await nextTick();
  const index = groupedByRepository.value
    ? items(lane, key).findIndex(item => item.number === number)
    : (combinedColumns.value[key] ?? []).findIndex(item => item.lane.repo.full_name.toLowerCase() === repository.toLowerCase() && item.issue.number === number);
  if (index < 0) return false;
  if (groupedByRepository.value) visibleLimit.value[lane.repo.full_name + key] = Math.max(shownLimit(lane.repo.full_name, key), index + 1);
  else combinedLimits.value[key] = Math.max(combinedLimit(key), index + 1);
  await nextTick();
  const target = document.getElementById(issueDomId(repository, number));
  if (!target) return false;
  clearTimeout(issueNavigationTimer);
  issueNavigationHighlight?.classList.remove("issue-navigation-highlight");
  target.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  target.focus({ preventScroll: true });
  target.classList.add("issue-navigation-highlight");
  issueNavigationHighlight = target;
  issueNavigationTimer = setTimeout(() => {
    issueNavigationHighlight?.classList.remove("issue-navigation-highlight");
    issueNavigationHighlight = null;
  }, 1500);
  return true;
}
// Notification clicks (#278) show the notified issue with the same pulse as parent navigation.
// A search that hides it is cleared, like parent navigation; an issue the board cannot show
// (hidden coordination issue, no longer in the loaded data, or not rendered in its column, #288)
// falls back to its repository.
async function revealNotifiedIssue(repository: string, number: number) {
  mobileToolsOpen.value = false;
  closeMobileBoardNavigator();
  const lane = lanes.value.find(item => item.repo.full_name.toLowerCase() === repository.toLowerCase());
  if (!lane) return;
  const issue = lane.issues.find(item => item.number === number);
  if (issue && !(hideCoordination.value && isCoordination(issue))) {
    const repositoryQuery = splitByRepository.value ? repositoryQueries.value[lane.repo.full_name] || "" : "";
    const filtered = !matchesIssueFilters(issue, query.value, repositoryQuery);
    if (await revealParentIssue(lane.repo.full_name, number)) {
      mobileNavigationAnnouncement.value = t("Visar #{number} i {repository}", { number, repository: lane.repo.full_name })
        + (filtered ? " " + t("Sökningen rensades så att issuet syns.") : "");
      return;
    }
  }
  if (currentView.value !== "overview") {
    currentView.value = "overview";
    if (window.location.hash !== "#overview") history.pushState(null, "", "#overview");
    await nextTick();
  }
  await revealRepository(lane.repo.full_name);
  mobileNavigationAnnouncement.value = t("#{number} visas inte på tavlan. Visar {repository}.", { number, repository: lane.repo.full_name });
}
// A worker-shown notice opens `#repo-<id>-issue-<n>`; on a cold start it waits for that repository's data.
let pendingIssueNavigation: IssueNavigationTarget | null = parseIssueNavigationHash(window.location.hash);
function consumeIssueNavigation() {
  const target = pendingIssueNavigation;
  if (!target) return;
  const lane = lanes.value.find(item => item.repo.id === target.repoId);
  if (!lane || lane.loading || restoring.value) return;
  pendingIssueNavigation = null;
  history.replaceState(null, "", "#overview");
  currentView.value = "overview";
  void nextTick(() => revealNotifiedIssue(lane.repo.full_name, target.number));
}
function selectNotifiedIssue(repo: Repo, issue: Issue) {
  void revealNotifiedIssue(repo.full_name, issue.number);
}
function initialLimit(repo: string) {
  return effectiveColumnLimit(columnLimit.value, repositoryColumnLimits.value, repo);
}
function shownLimit(repo: string, column: string) {
  return visibleLimit.value[repo + column] ?? initialLimit(repo);
}
function setColumnLimit(value: number | null) {
  if (value === null) return;
  columnLimit.value = value;
  for (const lane of lanes.value) {
    if (repositoryColumnLimits.value[lane.repo.full_name] === undefined) resetVisible(lane.repo.full_name);
  }
  save();
}
function resetVisible(repo: string) {
  for (const column of ["backlog", "progress", "closed"]) delete visibleLimit.value[repo + column];
}
function setRepositoryColumnLimit(repo: string, value: number | null) {
  if (value === null) delete repositoryColumnLimits.value[repo];
  else repositoryColumnLimits.value[repo] = value;
  resetVisible(repo);
  save();
}
const authBusy = ref(false);
// Demo/welcome navigation ends a pending sign-in (#417): stale awaits, catches and vault writes see the aborted signal.
// Startup restore needs no check: the welcome actions are not rendered while `restoring`.
let sessionLifetime = new AbortController();
function cancelAuthentication() {
  sessionLifetime.abort();
  sessionLifetime = new AbortController();
  authBusy.value = false;
  answerAccountSwitch(false);
}
const restoring = ref(true);
const savedSession = ref(false);
const sessionToken = ref("");
watch([currentView, boardGrouping, sessionToken, () => lanes.value.map(lane => lane.repo.full_name).sort().join("\n")], () => {
  focusedSidebarRepository.value = null;
  statisticsNavigation.value = undefined;
});

watch([currentView, boardGrouping, sessionToken], clearRepositoryHighlight);
watch([sessionToken, isDemo, publicMode, () => user.value?.login], () => { selectedCombinedRepository.value = null; });
watch([authBusy, () => lanes.value.map(lane => lane.repo.full_name)], ([connecting, names]) => {
  if (!connecting && selectedCombinedRepository.value && !names.includes(selectedCombinedRepository.value)) selectedCombinedRepository.value = null;
});
watch([restoring, () => lanes.value.map(lane => `${lane.repo.id}:${lane.loading}`).join("\n")], consumeIssueNavigation, { immediate: true });
const logoutPrompt = ref(false);
const logoutBusy = ref(false);
const handoffOpen = ref(false);
const scannerOpen = ref(false);
const accountSwitch = ref<{ current: string | null; incoming: string } | null>(null);
let resolveAccountSwitch: ((confirmed: boolean) => void) | null = null;
function answerAccountSwitch(confirmed: boolean) {
  const resolve = resolveAccountSwitch;
  resolveAccountSwitch = null;
  accountSwitch.value = null;
  resolve?.(confirmed);
}
/** Unsigned handoff payloads may come from anyone; never replace a different saved sign-in silently. */
async function confirmAccountSwitch(current: string | null, token: string): Promise<boolean> {
  const signal = sessionLifetime.signal;
  const incoming = (await new GitHub(token).user()).login;
  if (signal.aborted) return false;
  answerAccountSwitch(false);
  return new Promise(resolve => {
    resolveAccountSwitch = resolve;
    accountSwitch.value = { current, incoming };
  });
}
async function importScanned(payload: HandoffSettings) {
  const signal = sessionLifetime.signal;
  scannerOpen.value = false;
  // A user-started scan while signed in is meant to sync preferences, so a different account still needs consent.
  if (user.value && !isDemo.value && sessionToken.value && payload.token !== sessionToken.value) {
    try {
      if (!await confirmAccountSwitch(user.value.login, payload.token)) return;
    } catch (e) {
      if (!signal.aborted) error.value = message(e);
      return;
    }
  }
  if (!signal.aborted) await connect(payload.token, payload);
}
const commitRetry = ref(0);
// Bumped per repository so a sync only revalidates relations on that repository's cards (#149).
const relationsRevisions = ref<Record<string, number>>({});
const permissionReport = ref<PermissionReport>([]);
const permissionAcknowledgements = ref<string[]>([]);
function setPermissionAcknowledgements(value: string[]) {
  permissionAcknowledgements.value = restorePermissionAcknowledgements(value);
  save();
}
const permissionsChecking = ref(false);
let permissionRun = 0;
const permissionRepos = computed(() => repos.value.filter(repo => selected.value.includes(repo.full_name) && !externalNames.value.has(repo.full_name)));
async function refreshPermissions(force = false) {
  const client = api;
  const session = generation;
  if (!client || !user.value || isDemo.value) return;
  const run = ++permissionRun;
  permissionsChecking.value = true;
  try {
    const report = await client.checkPermissions(permissionRepos.value, { force });
    if (run === permissionRun && client === api && session === generation) {
      const acknowledgements = reconcilePermissionAcknowledgements(permissionAcknowledgements.value, report);
      if (JSON.stringify(acknowledgements) !== JSON.stringify(permissionAcknowledgements.value)) setPermissionAcknowledgements(acknowledgements);
      permissionReport.value = report;
      if (force) commitRetry.value++;
    }
  } catch {
    if (run === permissionRun) permissionReport.value = [];
  } finally {
    if (run === permissionRun) permissionsChecking.value = false;
  }
}
watch([sessionToken, permissionRepos], () => {
  permissionRun++;
  permissionReport.value = [];
  permissionsChecking.value = false;
  void refreshPermissions();
}, { flush: "post" });
const notificationRepos = ref<string[]>([]);
const notificationSounds = ref(true);
const notificationNotice = ref("");
const notificationNoticeRepo = ref<string | null>(null);
const permission = ref(notificationPermission());
const notificationPending = ref<string | null>(null);
const recentClosures = ref(new Set<string>());
const closureTracker = new ClosureTracker();
const statusTracker = new StatusTransitionTracker();
const issueEventTracker = new IssueStateEventTracker();
const audioUnavailableText = "Ljud kunde inte aktiveras. Klicka eller tryck på en tangent i dashboarden för att försöka igen. Notiser fungerar fortfarande.";
// Background playback failures stay silent. Explain unavailable audio only when
// the user explicitly enables repository notifications below.
const statusPlayer = new StatusSoundPlayer();
watch(notificationSounds, enabled => {
  if (!enabled) void statusPlayer.release();
}, { flush: "sync" });
function setNotificationSounds(enabled: boolean) {
  notificationSounds.value = enabled;
  if (enabled && notificationRepos.value.some(notificationsEnabled)) void statusPlayer.unlock();
  save();
}
const activity = new ActivityTracker();
const activityRevision = ref(0);
// Activity markers are re-evaluated when one appears or expires, never on a per-second clock (#120).
const activityNow = ref(Date.now());
let activityTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleActivity() {
  clearTimeout(activityTimer);
  const next = activity.nextChange(activityNow.value);
  if (next !== null) activityTimer = setTimeout(() => { activityNow.value = Date.now(); scheduleActivity(); }, next - activityNow.value + 10);
}
watch(activityRevision, () => { activityNow.value = Date.now(); scheduleActivity(); });
/** One set of card props for the card view and expanded list rows (#154). */
function cardProps(lane: Lane, issue: Issue, showRepository = false) {
  const repo = lane.repo.full_name, load = isDemo.value ? undefined : loaders(repo);
  return {
    issue, repository: repo, showRepository, assignedColor: workspaceRepositoryColors.value[repo],
    loadRelations: load?.relations, relationsRevision: relationsRevisions.value[repo] ?? 0,
    rules: rules.value[repo] || {}, timedOut: issueTimedOut(repo, issue), check: issueCheck(lane), timeoutOverrunPercent: timeoutSettings.value.timeoutOverrunPercent, timeoutEstimateMs: timeoutEstimateMs(repo, issue),
    loadCommit: load?.commit, demo: isDemo.value, loadComments: load?.comments, commentsSession: generation,
    commitRetry: commitRetry.value, recentMove: activity.moved(repo, issue, activityNow.value),
    newComments: activity.newComments(repo, issue, activityNow.value),
    celebrate: recentClosures.value.has(closureKey(repo, issue)),
    navigationRevision: parentNavigationRevision.value,
    openRevision: openIssueRequest.value?.repository === repo && openIssueRequest.value.number === issue.number ? openIssueRequest.value.revision : undefined,
  };
}
function rowProps(lane: Lane, issue: Issue, showRepository = false) {
  const repo = lane.repo.full_name, load = isDemo.value ? undefined : loaders(repo);
  return {
    issue, repository: repo, showRepository, assignedColor: workspaceRepositoryColors.value[repo],
    loadRelations: load?.relations, relationsRevision: relationsRevisions.value[repo] ?? 0,
    rules: rules.value[repo] || {}, timedOut: issueTimedOut(repo, issue), check: issueCheck(lane),
    timeoutOverrunPercent: timeoutSettings.value.timeoutOverrunPercent,
    timeoutEstimateMs: timeoutEstimateMs(repo, issue),
    demo: isDemo.value, loadComments: load?.comments, commentsSession: generation,
    recentMove: activity.moved(repo, issue, activityNow.value),
    newComments: activity.newComments(repo, issue, activityNow.value),
    celebrate: recentClosures.value.has(closureKey(repo, issue)),
    navigationRevision: parentNavigationRevision.value,
    openRevision: openIssueRequest.value?.repository === repo && openIssueRequest.value.number === issue.number ? openIssueRequest.value.revision : undefined,
  };
}
function readIssue(repo: string, issue: Issue) {
  activity.read(repo, issue);
  activityRevision.value++;
  save();
}
const celebrationTimers = new Set<ReturnType<typeof setTimeout>>();
// Pending closures (#381): one targeted issue request verifies a card that left In progress.
const pendingClosures = new PendingClosures({
  canRequest: () => !!api && verificationAllowed({ retryAfterMs: api.retryAfterMs(), remainingQuota: api.rateLimit()?.remaining, online: navigator.onLine }),
  async verify(repository, issue) {
    const client = api, repo = lanes.value.find(lane => lane.repo.full_name === repository)?.repo;
    if (!client || !repo) return { kind: "gone" };
    try {
      const verified = await client.activeIssue(repo, issue, { ...rules.value[repository] });
      return client === api ? { kind: "issue", issue: verified } : { kind: "error" };
    } catch (cause) {
      return cause instanceof GitHubApiError && (cause.status === 404 || cause.status === 410) ? { kind: "gone" } : { kind: "error" };
    }
  },
  apply(repository, issue) {
    let changed = false;
    const next = lanes.value.map(lane => {
      if (lane.repo.full_name !== repository || lane.loading || lane.error) return lane;
      const merged = mergeVerified(lane, issue, { ...rules.value[repository] });
      changed ||= merged !== lane;
      return merged;
    });
    if (changed) { recordIssueStateEvents(next); boardMoves.arm(); lanes.value = next; void persistContent(true); }
  },
  reconcile(repository) {
    if (selected.value.includes(repository)) void refresh(false, false, true, false, [repository]).catch(() => {});
  },
  onChange(entries) { pendingClosureEntries.value = entries; },
});
function clearClosureFeedback() {
  pendingClosures.clear();
  timeoutTracker.clear();
  timedOut.value = [];
  statusTracker.clear();
  issueEventTracker.clear();
  statusPlayer.clear();
  activity.clear();
  closureTracker.clear();
  recentClosures.value.clear();
  for (const timer of celebrationTimers) clearTimeout(timer);
  celebrationTimers.clear();
  notificationNotice.value = "";
}
function notificationsEnabled(repo: string) {
  return (
    permission.value === "granted" && notificationRepos.value.includes(repo)
  );
}
async function toggleNotifications(repo: string) {
  if (notificationPending.value) return;
  notificationNotice.value = "";
  notificationNoticeRepo.value = repo;
  permission.value = notificationPermission();
  if (
    notificationRepos.value.includes(repo) &&
    permission.value === "granted"
  ) {
    statusPlayer.clear();
    notificationRepos.value = notificationRepos.value.filter(
      (name) => name !== repo,
    );
    save();
    return;
  }
  const run = generation;
  notificationPending.value = repo;
  // Start audio while the click still supplies browser user activation.
  const audioReady = notificationSounds.value ? statusPlayer.unlock() : Promise.resolve(true);
  try {
    const result = await requestNotifications();
    if (run !== generation) return;
    permission.value = result;
    if (result === "granted") {
      if (!notificationRepos.value.includes(repo))
        notificationRepos.value.push(repo);
      save();
      const soundReady = await audioReady;
      if (run !== generation) return;
      notificationNotice.value = t(notificationSounds.value ?
        "Notiser på för {repo}. Statusändringar spelar ljud och nya stängningar meddelas medan dashboarden är öppen. Webbläsaren kan fördröja uppdateringar i bakgrunden."
        : "Notiser på för {repo}. Nya stängningar meddelas medan dashboarden är öppen. Webbläsaren kan fördröja uppdateringar i bakgrunden.",
        { repo },
      ) + (soundReady || !notificationSounds.value ? "" : " " + t(audioUnavailableText));
    } else {
      notificationNotice.value =
        result === "unsupported"
          ? t(
              "Den här webbläsaren stöder inte notiser här. Använd en datorwebbläsare med HTTPS.",
            )
          : result === "denied"
            ? t(
                "Notiser är blockerade. Tillåt notiser för den här webbplatsen i webbläsarens inställningar och försök igen.",
              )
            : t(
                "Notiser aktiverades inte. Du kan försöka igen med klockan vid projektet.",
              );
    }
  } catch {
    if (run === generation)
      notificationNotice.value = t(
        "Webbläsaren kunde inte aktivera notiser. Kontrollera webbplatsens behörigheter.",
      );
  } finally {
    await audioReady;
    if (run === generation) notificationPending.value = null;
  }
}
async function sendClosure(lane: Lane, issue: import("./lib/model").Issue) {
  const run = generation;
  try {
    await notifyClosure(lane.repo, issue, selectNotifiedIssue);
  } catch {
    if (run !== generation) return;
    notificationRepos.value = notificationRepos.value.filter(
      (name) => name !== lane.repo.full_name,
    );
    save();
    notificationNoticeRepo.value = lane.repo.full_name;
    notificationNotice.value = t(
      "Notiser kunde inte visas och har stängts av för {repo}. Kontrollera webbläsarens stöd och behörigheter.",
      { repo: lane.repo.name },
    );
  }
}
function recordIssueStateEvents(result: Lane[]) {
  // Preserve the last verified state while GitHub’s issue lists lag a closure.
  const observed = result.map(lane => ({ ...lane, issues: [...lane.issues, ...pendingClosureEntries.value
    .filter(entry => entry.repository.toLowerCase() === lane.repo.full_name.toLowerCase() && !lane.issues.some(issue => issue.id === entry.issue.id))
    .map(entry => entry.issue)] }));
  const changes = issueEventTracker.update(observed, rules.value, hideCoordination.value);
  if (changes.length) {
    eventHistory.value = appendEvents(eventHistory.value, changes.map(({ repository, issue, from, to }) => ({
      source: `issue:${repository}:${issue.id}`, severity: "info", repository, issue: issue.number, from, to,
      message: t("#{number}: {title} · {from} → {to}", { number: issue.number, title: issue.title, from: eventStatusLabel(from), to: eventStatusLabel(to) }),
    })), Date.now(), dashboardForeground());
    void save();
  }
}
function closureFeedback(result: Lane[], fullSnapshot = true) {
  result = result.filter(lane => !lane.loading);
  relationsRevisions.value = { ...relationsRevisions.value, ...Object.fromEntries(result.map(lane => [lane.repo.full_name, (relationsRevisions.value[lane.repo.full_name] ?? 0) + 1])) };
  activity.retain(selected.value);
  activity.update(result, rules.value, Date.now(), { discoverNew: fullSnapshot, observedAt: Object.fromEntries(lastSynced) });
  activityRevision.value++;
  recordIssueStateEvents(result);
  permission.value = notificationPermission();
  statusTracker.retain(selected.value);
  issueEventTracker.retain(selected.value);
  statusPlayer.play(statusTracker.update(result, rules.value, repo => notificationSounds.value && notificationsEnabled(repo), hideCoordination.value));
  for (const lane of result) {
    for (const issue of closureTracker.update(lane)) {
      if (hideCoordination.value && isCoordination(issue)) continue;
      const key = closureKey(lane.repo.full_name, issue);
      recentClosures.value.add(key);
      const timer = setTimeout(() => {
        recentClosures.value.delete(key);
        celebrationTimers.delete(timer);
      }, 6000);
      celebrationTimers.add(timer);
      if (notificationsEnabled(lane.repo.full_name)) {
        void sendClosure(lane, issue);
      }
    }
  }
}
let api: GitHub | null = null;
let generation = 0;
let selectionRevision = 0;
const repositoryRequests = new RepositoryRequestQueue();
let repositoryRequestClient: GitHub | null = null;
// Scan on data changes and when the next work period crosses the threshold, not every second (#120).
const timeoutCheck = ref(0);
let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
const loggedIn = computed(() => Boolean(user.value));
const workspaceOpen = computed(() => loggedIn.value || isDemo.value || publicMode.value);
const connectionLabel = computed(() =>
  loggedIn.value ? t("GitHub anslutet") : publicMode.value ? t("Publik vy") : isDemo.value ? t("Demoläge") : t("Ej ansluten"),
);
const filteredRepos = computed(() =>
  repos.value.filter((r) => !externalNames.value.has(r.full_name) &&
    r.full_name.toLowerCase().includes(repoQuery.value.toLowerCase()),
  ),
);
const filteredExternalRepos = computed(() =>
  externalRepos.value.filter((r) => r.full_name.toLowerCase().includes(repoQuery.value.toLowerCase())),
);
// Column titles follow the interface language (#515), matching the status chips and mobile navigation.
const columns = computed(() => (["backlog", "progress", "closed"] as const).map(key => ({ key, title: mobileStatusLabel(key) })));
// Column sort (#286): one global choice per column, shared by Cards, List, split and combined boards. Not private, so a plain preference like theme.
const COLUMN_SORT_KEY = "issueflow-column-sort";
function storedColumnSorts(): Record<string, ColumnSort> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLUMN_SORT_KEY) || "{}") as Record<string, unknown>;
    return Object.fromEntries(["backlog", "progress", "closed"].map(key => [key, validColumnSort(key, raw?.[key])]));
  } catch { return { backlog: "default", progress: "default", closed: "default" }; }
}
const columnSorts = ref<Record<string, ColumnSort>>(storedColumnSorts());
function setColumnSort(key: string, sort: ColumnSort) {
  columnSorts.value = { ...columnSorts.value, [key]: sort };
  try { localStorage.setItem(COLUMN_SORT_KEY, JSON.stringify(columnSorts.value)); } catch { /* The choice still applies for this visit. */ }
}
// Per-repository searches belong to the split view only; the combined board uses the main search alone (#132).
const activeRepositoryQueries = computed<Record<string, string>>(() => splitByRepository.value ? repositoryQueries.value : {});
// Filtered and sorted once per data or filter change instead of on every render (#120).
const laneColumns = computed(() => new Map(boardLanes.value.map((lane) => {
  const issues = lane.issues.filter(
    (i) =>
      (!hideCoordination.value || !isCoordination(i)) &&
      matchesIssueFilters(i, query.value, activeRepositoryQueries.value[lane.repo.full_name] || ""),
  );
  const repoRules = rules.value[lane.repo.full_name];
  return [lane.repo.full_name, { issues, ...Object.fromEntries(columns.value.map(col => [col.key, sortedIssues(issues, col.key, repoRules, columnSorts.value[col.key])])) } as Record<string, Issue[]>];
})));
function laneIssues(lane: Lane) { return laneColumns.value.get(lane.repo.full_name)?.issues ?? []; }
function items(lane: Lane, key: string) { return laneColumns.value.get(lane.repo.full_name)?.[key] ?? []; }
/** List swimlanes (#441): a cell's total, shown in its status row only while the display limit hides issues. */
function hiddenCellCount(lane: Lane, laneIndex: number, key: string) {
  if (lane.loading || laneIndex >= renderedLanes.value || (lane.error && !lane.issues.length)) return null;
  const count = items(lane, key).length;
  return count > shownLimit(lane.repo.full_name, key) ? count : null;
}
const combinedColumns = computed(() => Object.fromEntries(columns.value.map(col => [col.key, combinedItems(contentLanes.value, col.key, rules.value, { query: query.value, hideCoordination: hideCoordination.value }, columnSorts.value[col.key])])));
// Column estimates (#140) read the filtered issues shown; stable arrays keep the header clocks quiet.
const laneEstimateGroups = computed(() => new Map(lanes.value.map((lane) => [lane.repo.full_name,
  [{ issues: laneColumns.value.get(lane.repo.full_name)?.issues ?? [], rules: rules.value[lane.repo.full_name] }]])));
const combinedEstimateGroups = computed(() => contentLanes.value.filter((lane) => !lane.loading).map((lane) => ({
  issues: lane.issues.filter((issue) => (!hideCoordination.value || !isCoordination(issue)) && matchesIssueFilters(issue, query.value, "")),
  rules: rules.value[lane.repo.full_name],
})));
// Match the current column calibration, including filters and loading repository exclusion.
const repositoryOwnerDisplay = ref<RepositoryOwnerDisplay>("auto");
provideRepositoryDisplayNames(() => orderedLanes.value.map(lane => lane.repo.full_name), () => !splitByRepository.value, () => repositoryOwnerDisplay.value);
const issueGroups = provideIssueEstimates(() => splitByRepository.value ? laneEstimateGroups.value : new Map(
  contentLanes.value.filter(lane => !lane.loading).map((lane, index) => [lane.repo.full_name, [combinedEstimateGroups.value[index]!]]),
), () => !splitByRepository.value);
const timeoutCalibrationLanes = computed(() => lanes.value.filter(lane => splitByRepository.value || !lane.loading).map(lane => ({
  ...lane, issues: splitByRepository.value ? laneIssues(lane) : lane.issues.filter(issue =>
    (!hideCoordination.value || !isCoordination(issue)) && matchesIssueFilters(issue, query.value, "")),
})));
// A parent is timed against its group size once its sub-issues are loaded (#472).
const timeoutSizes = (repo: string, issue: Issue, at: number) => issueGroups.groupSize(repo, issue, at).points;
let scannedUnchecked = laneFreshness.unchecked.value;
watch([lanes, rules, timeoutCheck, timeoutSettings, timeoutCalibrationLanes, showingCache, restoring, busy, hideCoordination, issueGroups.scopes, laneFreshness.unchecked], () => {
  clearTimeout(timeoutTimer);
  // A timer that ran out while the device slept may fire before any return event.
  laneFreshness.update();
  const unchecked = laneFreshness.unchecked.value, released = unchecked !== scannedUnchecked;
  scannedUnchecked = unchecked;
  if (!timeoutSettings.value.timeoutEnabled) {
    timedOut.value = [];
    timeoutTracker.scan(lanes.value, rules.value, timeoutSettings.value, boardNow(), { notify: false });
    return;
  }
  // Each repository is judged as soon as it has been checked, without waiting for the others (#553).
  if (busy.value && !released) return;
  // Board time, like the cards' timers: a slow device clock must not delay timeouts (#376).
  const at = boardNow();
  const bases = timeoutBases(timeoutCalibrationLanes.value, rules.value, at);
  const next = nextTimeout(lanes.value, rules.value, timeoutSettings.value, at, bases, timeoutSizes);
  if (next !== null) timeoutTimer = setTimeout(() => timeoutCheck.value++, Math.min(2147483647, Math.max(1, next - at)));
  const result = timeoutTracker.scan(lanes.value, rules.value, timeoutSettings.value, at,
    { notify: !showingCache.value && !restoring.value, bases, sizes: timeoutSizes, unchecked });
  timedOut.value = result.active.filter(entry => !hideCoordination.value || !isCoordination(entry.issue));
  for (const entry of result.newlyTimedOut) {
    if ((hideCoordination.value && isCoordination(entry.issue)) || !notificationsEnabled(entry.repo)) continue;
    const repo = lanes.value.find(lane => lane.repo.full_name === entry.repo)?.repo;
    if (repo) void notifyTimeout(repo, entry.issue, entry.estimatedMs, timeoutSettings.value.timeoutOverrunPercent, selectNotifiedIssue, rules.value[entry.repo]).catch(() => {});
  }
}, { deep: true });
function combinedLimit(key: string) { return combinedLimits.value[key] ?? columnLimit.value; }
function resetCombinedLimit(key: string) {
  const next = { ...combinedLimits.value };
  delete next[key];
  combinedLimits.value = next;
}
watch(columnLimit, () => { combinedLimits.value = {}; });
// One set of loaders per repository and session keeps card props stable between renders (#120).
const loaderCache = new Map<string, { client: GitHub; run: number; comments: (issue: Issue) => ReturnType<GitHub["issueComments"]>;
  relations: (issue: Issue) => ReturnType<GitHub["issueRelations"]>; commit: (issue: Issue) => ReturnType<GitHub["closingCommit"]> }>();
function loaders(repo: string) {
  const client = api;
  const run = generation;
  if (!client) return undefined;
  const cached = loaderCache.get(repo);
  if (cached?.client === client && cached.run === run) return cached;
  const guard = <T,>(result: T) => {
    if (client !== api || run !== generation) throw new Error("Session changed");
    return result;
  };
  const created = { client, run,
    comments: async (issue: Issue) => guard(await client.issueComments(repo, issue.number)),
    relations: async (issue: Issue) => guard(await client.issueRelations(repo, issue)),
    commit: async (issue: Issue) => guard(await client.closingCommit(repo, issue)) };
  loaderCache.set(repo, created);
  return created;
}
const subIssueBoardIndex = computed(() => new Map(lanes.value.map(lane =>
  [lane.repo.full_name.toLowerCase(), new Map(lane.issues.map(issue => [issue.id, issue]))])));
provideSubIssues({
  async load(repository, issue) {
    const client = api, run = generation;
    if (!client || isDemo.value) return null;
    const result = await client.subIssues(repository, issue);
    return client === api && run === generation ? result : null;
  },
  rules: repository => rules.value[repository] ?? Object.entries(rules.value).find(([name]) => name.toLowerCase() === repository.toLowerCase())?.[1] ?? {},
  known: (repository, id) => subIssueBoardIndex.value.get(repository.toLowerCase())?.get(id),
  revision: repository => relationsRevisions.value[repository] ?? 0,
});
provide(fileLoaderKey, async (repository: string, path: string, ref?: string) => {
  const client = api, run = generation;
  if (!client || isDemo.value) return null;
  const repoFileRef = parseGitHubRepoFileUrl(path);
  const targetRepo = repoFileRef?.repository || repository;
  const targetPath = repoFileRef?.path || path;
  const targetRef = repoFileRef?.ref || ref;
  const result = await client.repoFile(targetRepo, targetPath, targetRef);
  if (client !== api || run !== generation) return null;
  if (result) return result;
  const error = client.getRepoFileError(targetRepo, targetPath, targetRef);
  const lane = lanes.value.find(l => l.repo.full_name.toLowerCase() === targetRepo.toLowerCase());
  const isPrivate = lane ? Boolean(lane.repo.private) : true;
  return {
    url: null,
    error: {
      status: error?.status,
      permissionDenied: error?.permissionDenied,
      repo: targetRepo,
      isPrivate,
    },
  };
});
const activityClock = useNow(at => untilNext(at, 60000), { board: true });
function observedRepositoryActivity(lane: Lane) {
  const activity = repositoryActivity(lane, rules.value[lane.repo.full_name] || {}, Math.max(activityClock.value, Date.now()));
  return activity ? [activity] : [];
}
const statisticsRepositories = computed(() => orderedLanes.value.map(lane => lane.repo));
const unreadOverviewCount = computed(() => {
  activityRevision.value;
  return countUnreadActivity(activity, lanes.value, activityNow.value,
    issue => !hideCoordination.value || !isCoordination(issue));
});
const sidebarRepos = computed(() => {
  activityRevision.value;
  const names = orderedLanes.value.map(lane => lane.repo.full_name);
  return summarizeLanes(orderedLanes.value, rules.value, hideCoordination.value,
    (repo, issue) => activity.changedAt(repo, issue, activityNow.value), externalNames.value).map(repo => ({ ...repo, name: sidebarRepositoryDisplayName(repo.fullName, names, repositoryOwnerDisplay.value) }));
});
// #430: wakes exactly when the next repository's grace expires; no polling and no API calls.
const inactivityNow = useNow(at => {
  let wait = Infinity;
  for (const repo of sidebarRepos.value) {
    if (repo.loading || repo.backlog || repo.progress) continue;
    const until = inactiveAfter(repo, inactiveGraceMs.value);
    if (until !== null && until > at) wait = Math.min(wait, until - at);
  }
  return wait;
});
const sidebarRepoByName = computed(() => new Map(sidebarRepos.value.map(repo => [repo.fullName, repo])));
// A saved choice without a loaded repository never empties the board.
const activeSoloRepository = computed(() => soloRepository.value && sidebarRepoByName.value.has(soloRepository.value) ? soloRepository.value : null);
const repositoryVisibilities = computed<Record<string, RepositoryVisibility>>(() => {
  const state = visibilityState();
  return Object.fromEntries(sidebarRepos.value.map(repo => [repo.fullName, repositoryVisibility(repo, state)]));
});
/** The board's repositories (#367): the left menu keeps hidden ones, split and combined boards leave them out. */
const contentLanes = computed(() => orderedLanes.value.filter(lane => !hiddenFromBoard(lane.repo.full_name)));
function laneHasOrchestras(lane: Lane) {
  return !lane.loading && progressOrchestras(lane.issues, rules.value[lane.repo.full_name]).length > 0;
}
/** The choice shows while there is an orchestra to group by, and stays while it is on so it can be turned off (#541). */
const canGroupOrchestras = computed(() => groupOrchestras.value || contentLanes.value.some(laneHasOrchestras));
watch(() => contentLanes.value.map(lane => lane.repo.full_name).join("\n"), () => {
  if (!contentLanes.value.some(lane => lane.repo.full_name === mobileNavigationRepository.value)) {
    mobileNavigationRepository.value = contentLanes.value[0]?.repo.full_name ?? "";
  }
}, { immediate: true });
/** Overview totals follow the board (#371): repositories hidden from it are left out. */
const stats = computed(() => {
  const all = contentLanes.value.flatMap((l) =>
    laneIssues(l).map((i) => ({ i, r: rules.value[l.repo.full_name] })),
  );
  return {
    open: all.filter(({ i }) => i.state === "open").length,
    progress: all.filter(({ i, r }) => column(i, r) === "progress").length,
    closed: all.filter(({ i }) => i.state === "closed").length,
  };
});
const workspaceRepositoryColors = computed(() => reconcileRepositoryColors(
  isDemo.value ? lanes.value.map(lane => lane.repo.full_name) : selected.value, repositoryColors.value,
));
provideProjectIcons(() => [...lanes.value.map(lane => lane.repo), ...repos.value], () => workspaceRepositoryColors.value);
// Optional artwork never delays the board and is looked up once per client/day, not each poll.
let projectIconPass = 0;
async function loadProjectIcons(retryMissing: readonly string[] = []) {
  const pass = ++projectIconPass, client = api, run = generation;
  if (!client || authBusy.value || restoring.value || isDemo.value) return;
  const targets = repos.value.filter(repo => selected.value.includes(repo.full_name));
  for (const repo of targets) {
    if (pass !== projectIconPass || client !== api || run !== generation) return;
    const previous = restoreProjectIcon(repo.projectIcon);
    if (previous && Date.now() - previous.checkedAt < PROJECT_ICON_LIFETIME && !(previous.data === null && retryMissing.includes(repo.full_name))) continue;
    const icon = await client.projectIcon(repo, retryMissing.includes(repo.full_name));
    if (pass !== projectIconPass || client !== api || run !== generation) return;
    if (!icon || !selected.value.includes(repo.full_name)) continue;
    applyProjectIcon(repo.full_name, icon);
  }
}
function applyProjectIcon(name: string, icon: ProjectIconMetadata) {
  const current = repos.value.find(item => item.full_name === name);
  if (!current || JSON.stringify(current.projectIcon) === JSON.stringify(icon)) return;
  repos.value = repos.value.map(item => item === current ? { ...item, projectIcon: icon } : item);
  lanes.value = lanes.value.map(lane => lane.repo.full_name === name ? { ...lane, repo: { ...lane.repo, projectIcon: icon } } : lane);
  if (publicMode.value) {
    publicSnapshots = publicSnapshots.map(entry => entry.lane.repo.full_name === name ? { ...entry, lane: { ...entry.lane, repo: { ...entry.lane.repo, projectIcon: icon } } } : entry);
    void save();
  }
  void persistContent();
}
// Picker icons (#421): rows request their artwork as they become visible, three at a time,
// through the same resolver cache/deduplication as the board; initials remain the fallback.
const pickerIcons = new ProjectIconQueue(async name => {
  // The picker can open inside the connect flow; rows seen then wait until the session settles.
  if (authBusy.value || restoring.value) await new Promise<void>(resolve => {
    const stop = watch(() => !authBusy.value && !restoring.value, ready => { if (ready) { stop(); resolve(); } });
  });
  const client = api, run = generation, repo = repos.value.find(item => item.full_name === name);
  if (!client || !repo || !picker.value || isDemo.value) return;
  const previous = restoreProjectIcon(repo.projectIcon);
  if (previous && Date.now() - previous.checkedAt < PROJECT_ICON_LIFETIME) return;
  const icon = await client.projectIcon(repo);
  if (icon && client === api && run === generation) applyProjectIcon(name, icon);
}, 3);
const pickerRowObserver = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
  for (const entry of entries) {
    const name = (entry.target as HTMLElement).dataset.pickerRepository;
    if (!name) continue;
    if (entry.isIntersecting) pickerIcons.add(name); else pickerIcons.remove(name);
  }
});
/** `v-picker-row`: observes a picker row so only shown repositories look up icons. */
const vPickerRow = {
  mounted(element: HTMLElement) { if (pickerRowObserver) pickerRowObserver.observe(element); else if (element.dataset.pickerRepository) pickerIcons.add(element.dataset.pickerRepository); },
  beforeUnmount(element: HTMLElement) { pickerRowObserver?.unobserve(element); if (element.dataset.pickerRepository) pickerIcons.remove(element.dataset.pickerRepository); },
};
onUnmounted(() => { pickerRowObserver?.disconnect(); pickerIcons.clear(); });
// Catalog revalidation (#421): about hourly while the app is used, bound to the signed-in
// account. The minute clock pauses in hidden tabs, so resuming catches up a single overdue check.
const catalog = createCatalogRevalidation({
  scope: () => api?.authenticated && user.value && sessionToken.value && !isDemo.value && !publicMode.value
    ? [api, generation, user.value.login, sessionToken.value] : null,
  allowed: () => !!api && !authBusy.value && !restoring.value && !logoutBusy.value &&
    verificationAllowed({ retryAfterMs: api.retryAfterMs(), remainingQuota: api.rateLimit()?.remaining, online: navigator.onLine }),
  fetch: () => api!.repos(),
  apply: applyRepositoryCatalog,
  retryAfterMs: () => api?.retryAfterMs(),
});
function applyRepositoryCatalog(fetched: Repo[]) {
  const own = repos.value.filter(repo => !externalNames.value.has(repo.full_name));
  // Manually added public projects keep their group; selections, order and settings are untouched.
  const next = mergeExternalRepositories(mergeRepositoryCatalog(own, fetched, selected.value), externalRepos.value);
  if (JSON.stringify(next) === JSON.stringify(repos.value)) return;
  repos.value = next;
  void persistContent();
}
const catalogClock = useNow(at => untilNext(at, 60000));
watch(catalogClock, () => { void catalog.check(); });
// Opening the picker is when new repositories matter most; a slightly stale catalog is rechecked.
watch(picker, open => { if (open) void catalog.check(CATALOG_PICKER_FRESH_MS); });
watch([() => repos.value.map(repo => repo.full_name).join("\n"), () => selected.value.join("\n"), authBusy, restoring, publicMode, isDemo, activityClock], () => { void loadProjectIcons(); });
const eventHistory = ref(emptyEventHistory());
const eventHistoryOpen = ref(false);
const eventHistoryErrors = ref(false);
/** Several projects recovering in one pass form one event naming them all (#434). */
function combineRecoveries(recovered: EventSignal[]): EventSignal {
  return { source: "recovery", severity: "info", repository: recovered.map(item => item.repository ?? item.source).join(", "),
    message: t("Synkroniseringen fungerar igen för {count} projekt.", { count: recovered.length }) };
}
function dashboardForeground() { return document.visibilityState === "visible" && document.hasFocus(); }
function eventStatusLabel(status: IssueEventStatus) { return status === "closed" ? t("Stängda") : status === "integration" ? t("Väntar på integration") : status === "progress" ? t("Pågående") : "Backlog"; }
const eventBadgeSeverity = computed(() => unseenSeverity(eventHistory.value.entries));
const unseenEvents = computed(() => eventHistory.value.entries.filter(item => !item.seen).length);
const projectErrors = computed(() => contentLanes.value.filter(lane => lane.error).map(lane => ({ repository: lane.repo.full_name, message: lane.error! })));
function openEventHistory(showErrors = false) {
  eventHistoryErrors.value = showErrors;
  eventHistoryOpen.value = true;
}
/** Closes the dialog (it makes the board inert), shows the issue in its popup, or falls back to GitHub. */
async function openEventIssue(repository: string, number: number) {
  eventHistoryOpen.value = false;
  for (let i = 0; i < 3; i++) await nextTick();
  openIssueRequest.value = { repository, number, revision: ++openIssueRevision };
  const shown = await revealParentIssue(repository, number);
  await nextTick();
  openIssueRequest.value = null;
  if (!shown) window.open(`https://github.com/${repository}/issues/${number}`, "_blank", "noopener,noreferrer");
}
function resetEventHistory() {
  eventHistoryOpen.value = false;
  eventHistory.value = emptyEventHistory();
}
function markEventsSeen(ids: number[]) {
  eventHistory.value = seeEvents(eventHistory.value, ids);
  void save();
}
watch(() => ({
  account: user.value?.login, public: publicMode.value, demo: isDemo.value,
  busy: authBusy.value || restoring.value, refreshing: busy.value,
  lanes: lanes.value.map(lane => ({ repository: lane.repo.full_name, error: lane.error, loading: lane.loading, warning: lane.timerWarning })),
  error: error.value, sync: syncError.value, cache: cacheWarning.value, notice: notificationNotice.value,
  update: updateError.value, publicRepository: publicRepoError.value,
}), state => {
  if (state.busy) return;
  const signals: EventSignal[] = [];
  const scope = new Set<string>();
  for (const lane of state.lanes) {
    const source = "repository:" + lane.repository;
    // Pending requests are not recoveries. Keep their previous failure active until they settle.
    if (lane.loading) {
      signals.push(...eventHistory.value.active.filter(item => item.source === source || item.source === "timer:" + lane.repository));
      continue;
    }
    scope.add(source);
    if (lane.error) signals.push({ source, severity: "error", repository: lane.repository, message: lane.error, recovery: t("Synkroniseringen fungerar igen.") });
    // Lanes settle one by one; hold recoveries until the sync pass ends so they form one event (#434).
    else if (state.refreshing) signals.push(...eventHistory.value.active.filter(item => item.source === source && item.recovery));
    if (lane.warning) signals.push({ source: "timer:" + lane.repository, severity: "warning", repository: lane.repository, message: t("Vissa starttider kunde inte hämtas. Tidräknaren visas när historiken är tillgänglig.") });
  }
  if (state.error) signals.push({ source: "app", severity: "error", message: state.error });
  if (state.sync && !state.lanes.some(lane => lane.error === state.sync)) signals.push({ source: "sync", severity: "error", message: state.sync });
  if (state.update) signals.push({ source: "update", severity: "error", message: state.update });
  if (state.publicRepository) signals.push({ source: "public-repository", severity: "error", message: state.publicRepository });
  if (state.cache) signals.push({ source: "cache", severity: "warning", message: t("Innehållscachen kunde inte sparas. Översikten fungerar, men nästa start kan behöva hämta innehållet igen.") + " " + t(state.cache) });
  if (state.notice) signals.push({ source: "notification", severity: permission.value === "denied" ? "warning" : "info", message: state.notice, repository: notificationNoticeRepo.value ?? undefined });
  const next = reconcileEventHistory(eventHistory.value, signals, Date.now(), scope, dashboardForeground(), combineRecoveries);
  if (JSON.stringify(next) !== JSON.stringify(eventHistory.value)) {
    eventHistory.value = next;
    void save();
  }
}, { deep: true });
const transferablePreferences = computed<HandoffPreferences>(() => ({
  repositoryOwnerDisplay: repositoryOwnerDisplay.value,
  repositoryColors: workspaceRepositoryColors.value,
  projectOrder: projectOrder.value, collapsedRepos: collapsedRepos.value,
  columnLimit: columnLimit.value, repositoryColumnLimits: repositoryColumnLimits.value,
  notificationRepos: notificationRepos.value, notificationSounds: notificationSounds.value, language: preference.value,
  query: query.value, repositoryQueries: repositoryQueries.value, repoQuery: repoQuery.value,
  hideCoordination: hideCoordination.value, splitByRepository: splitByRepository.value, boardGrouping: boardGrouping.value,
  groupOrchestras: groupOrchestras.value,
  listMode: listMode.value, inactiveGraceMinutes: inactiveGraceMinutes.value, ...timeoutSettings.value,
  // Earlier versions reject a view they do not know, so the Orchestras page is kept by its address only (#542).
  currentView: currentView.value === "statistics" ? "statistics" as const : "overview" as const, statistics: statisticsPreferences.value,
}));
function applyChosenPreferences(value: HandoffPreferences, preserveNavigation = false) {
  repositoryOwnerDisplay.value = normalizeRepositoryOwnerDisplay(value.repositoryOwnerDisplay ?? repositoryOwnerDisplay.value);
  repositoryColors.value = value.repositoryColors ?? repositoryColors.value;
  projectOrder.value = value.projectOrder ?? projectOrder.value;
  collapsedRepos.value = value.collapsedRepos ?? collapsedRepos.value;
  columnLimit.value = value.columnLimit ?? columnLimit.value;
  repositoryColumnLimits.value = value.repositoryColumnLimits ?? repositoryColumnLimits.value;
  notificationRepos.value = value.notificationRepos ?? notificationRepos.value;
  notificationSounds.value = value.notificationSounds ?? notificationSounds.value;
  if (value.language !== undefined) setLanguage(value.language);
  query.value = value.query ?? query.value;
  repositoryQueries.value = value.repositoryQueries ?? repositoryQueries.value;
  repoQuery.value = value.repoQuery ?? repoQuery.value;
  hideCoordination.value = value.hideCoordination ?? hideCoordination.value;
  boardGrouping.value = boardGroupingFrom(value, boardGrouping.value);
  groupOrchestras.value = value.groupOrchestras ?? groupOrchestras.value;
  listMode.value = value.listMode ?? listMode.value;
  const legacyTimeout = value.timeoutMinutes !== undefined && value.timeoutEnabled === undefined && value.timeoutOverrunPercent === undefined;
  inactiveGraceMinutes.value = value.inactiveGraceMinutes ?? inactiveGraceMinutes.value;
  timeoutSettings.value = normalizeTimeoutSettings(legacyTimeout ? {} : { ...timeoutSettings.value, ...value });
  statisticsPreferences.value = value.statistics ?? statisticsPreferences.value;
  if (value.currentView && !(preserveNavigation && /^#(?:overview|orchestras(?:\/[^/]+)?|statistics(?:-repo-\d+)?|repo-\d+(?:-issue-\d+)?)$/.test(window.location.hash))) {
    currentView.value = value.currentView;
    history.replaceState(null, "", "#" + value.currentView);
  }
  visibleLimit.value = {};
  combinedLimits.value = {};
}
function applyImportedPreferences(incoming: HandoffSettings, available: Repo[]) {
  const state = mergeHandoffPreferences({ ...transferablePreferences.value, selected: selected.value, rules: rules.value }, incoming, available.map(repo => repo.full_name));
  selected.value = state.selected;
  rules.value = state.rules;
  applyChosenPreferences(state);
  return save();
}
watch([repositoryOwnerDisplay, query, repositoryQueries, repoQuery, hideCoordination, boardGrouping, groupOrchestras, listMode, currentView, statisticsPreferences, preference], () => save(), { deep: true });
// Periodic Background Sync (#129): keep the installed app's background check registered only
// while a signed-in account has notifications on for a selected repository. Untouched elsewhere.
const scheduleBackgroundCheck = createBackgroundCheckScheduler();
// A string key so the browser is only called when the effective state actually changes.
watch(() => restoring.value ? "" : JSON.stringify({
  loggedIn: loggedIn.value,
  demo: isDemo.value,
  notificationRepos: permission.value === "granted" ? notificationRepos.value.filter(repo => selected.value.includes(repo)) : [],
}), (key) => { if (key) void scheduleBackgroundCheck(JSON.parse(key)); }, { immediate: true });
/** Login whose encrypted settings were read successfully; saves for other accounts, or after a
 * failed read, are skipped so a transient storage error never overwrites saved settings. */
let settingsAccount: string | null = null;
type LoadedSettings = { login: string; value: Record<string, any> | null; readable: boolean };
async function readSettings(login: string): Promise<LoadedSettings> {
  try {
    const value = await loadSettings(login);
    return { login, value: value && typeof value === "object" ? value as Record<string, any> : null, readable: true };
  } catch {
    return { login, value: null, readable: false };
  }
}
/** Resolves once the encrypted write settles; failures never reject. */
function save(): Promise<void> {
  const account = publicMode.value ? PUBLIC_SETTINGS_ACCOUNT : user.value?.login;
  if (!account || settingsAccount !== account) return Promise.resolve();
  repositoryColors.value = workspaceRepositoryColors.value;
  try {
    return saveSettings(account, {
        ...(publicMode.value ? { publicRepositories: repos.value } : {}),
        preferences: transferablePreferences.value,
        selected: selected.value,
        projectOrder: projectOrder.value,
        ...(publicMode.value ? {} : { externalRepositories: externalRepos.value }),
        collapsedRepos: collapsedRepos.value,
        hideInactiveRepos: hideInactiveRepos.value,
        inactiveGraceMinutes: inactiveGraceMinutes.value,
        hiddenRepos: hiddenRepos.value,
        soloRepository: soloRepository.value,
        rules: rules.value,
        columnLimit: columnLimit.value,
        repositoryColumnLimits: repositoryColumnLimits.value,
        notificationRepos: notificationRepos.value,
        activityRead: activity.acknowledgements(),
        ...(!publicMode.value ? { eventHistory: eventHistory.value } : {}),
        permissionAcknowledgements: permissionAcknowledgements.value,
        ...timeoutSettings.value,
      }).catch(() => { /* App remains usable without storage. */ });
  } catch {
    return Promise.resolve(); // Unserializable state must not break the board.
  }
}
function restorePreferences(available: Repo[], settings: LoadedSettings) {
    resetEventHistory();
    if (settings.login !== PUBLIC_SETTINGS_ACCOUNT) eventHistory.value = restoreEventHistory(settings.value?.eventHistory);
    settingsAccount = settings.readable ? settings.login : null;
    permissionAcknowledgements.value = [];
    repositoryColors.value = {};
    projectOrder.value = reconcileOrder([], available.map(repo => repo.full_name));
    collapsedRepos.value = [];
    hideInactiveRepos.value = false;
    inactiveGraceMinutes.value = normalizeInactiveGraceMinutes(undefined);
    hiddenRepos.value = []; revealedRepos.value = []; clickRevealedRepo.value = null; soloRepository.value = null;
    columnLimit.value = defaultColumnLimit;
    timeoutSettings.value = normalizeTimeoutSettings({});
    repositoryColumnLimits.value = {};
    visibleLimit.value = {};
    combinedLimits.value = {};
    query.value = ""; repositoryQueries.value = {}; repoQuery.value = "";
    hideCoordination.value = true; boardGrouping.value = defaultBoardGrouping; groupOrchestras.value = false; orchestraRepository.value = null; statisticsPreferences.value = {};
    listMode.value = false;
    notificationSounds.value = true;
    repositoryOwnerDisplay.value = "auto";
    try {
      const saved = settings.value;
      if (saved) {
        timeoutSettings.value = normalizeTimeoutSettings(saved);
        inactiveGraceMinutes.value = normalizeInactiveGraceMinutes(saved.inactiveGraceMinutes);
        const limits = restoreColumnLimits(saved, available.map(repo => repo.full_name));
        columnLimit.value = limits.global;
        repositoryColumnLimits.value = limits.overrides;
        const layout = restoreLayout(saved, available.map(repo => repo.full_name));
        projectOrder.value = layout.order;
        collapsedRepos.value = layout.collapsed;
        // The older showInactiveRepos only expanded the sidebar group; it never hid board content.
        if (typeof saved.hideInactiveRepos === "boolean") hideInactiveRepos.value = saved.hideInactiveRepos;
        hiddenRepos.value = restoreHiddenRepositories(saved.hiddenRepos, available.map(repo => repo.full_name));
        soloRepository.value = restoreHiddenRepositories([saved.soloRepository], available.map(repo => repo.full_name))[0] ?? null;
        activity.restore(saved.activityRead);
        permissionAcknowledgements.value = restorePermissionAcknowledgements(saved.permissionAcknowledgements);
        selected.value = Array.isArray(saved.selected)
          ? saved.selected.filter(
              (n: unknown) =>
                typeof n === "string" &&
                available.some((r) => r.full_name === n),
            )
          : [];
        notificationRepos.value = Array.isArray(saved.notificationRepos)
          ? saved.notificationRepos.filter(
              (name: unknown) =>
                typeof name === "string" &&
                available.some((repo) => repo.full_name === name),
            )
          : [];
        rules.value =
          saved.rules && typeof saved.rules === "object" ? saved.rules : {};
        if (saved.preferences) {
          const preferences = parseHandoffPreferences(saved.preferences);
          const state = mergeHandoffPreferences({ ...transferablePreferences.value, selected: selected.value, rules: rules.value }, { selected: selected.value, rules: rules.value, preferences }, available.map(repo => repo.full_name));
          applyChosenPreferences(state, true);
        }
      }
    } catch {
      /* Ignore invalid preferences. */
    }
}
/** Anonymous workspaces never create, replace or delete a credential. */
async function openPublicWorkspace() {
  if (authBusy.value) return;
  const signal = sessionLifetime.signal;
  authBusy.value = true;
  const run = ++generation;
  selectionRevision++; repositoryRequests.clear(); clearClosureFeedback();
  const client = new GitHub();
  try {
    const [settings, snapshots] = await Promise.all([readSettings(PUBLIC_SETTINGS_ACCOUNT), readPublicContent()]);
    const available: Repo[] = Array.isArray(settings.value?.publicRepositories)
      ? settings.value!.publicRepositories.slice(0, 100).map(publicRepositoryRecord).filter((repo: Repo | null): repo is Repo => repo !== null) : [];
    if (run !== generation) return;
    api = client; sessionToken.value = ""; user.value = null;
    isDemo.value = false; publicMode.value = true;
    publicSnapshots = snapshots.filter(entry => available.some(repo => repo.id === entry.lane.repo.id && repo.full_name === entry.lane.repo.full_name));
    lastSynced.clear(); lastFullSynced.clear(); repoSyncedAt.value = {}; refreshed.value = null; repoBackoff.clear();
    laneFreshness.clear();
    lanes.value = []; repos.value = available; externalRepos.value = []; selected.value = []; notificationRepos.value = [];
    restorePreferences(available, settings);
    rememberPublicWorkspace(true);
    reconcileSelection();
    error.value = ""; tokenPanel.value = false; tokenInput.value = "";
    if (selected.value.length) await refreshPublicSelection();
    else picker.value = true;
  } catch (cause) { if (!signal.aborted) error.value = message(cause); }
  finally { if (!signal.aborted) authBusy.value = false; }
}
/** Restoring or changing public selection only fetches missing/expired whole repositories. */
async function refreshPublicSelection() {
  const now = Date.now();
  publicSnapshots = publicSnapshots.filter(entry => now >= entry.syncedAt && now - entry.syncedAt < PUBLIC_CONTENT_LIFETIME_MS);
  const usable = new Map(publicSnapshots.map(entry => [entry.lane.repo.full_name, entry]));
  lanes.value = lanes.value.map(lane => {
    const cached = usable.get(lane.repo.full_name);
    if (!cached || cached.lane.repo.id !== lane.repo.id) return lane;
    markSynced([lane.repo.full_name], cached.syncedAt);
    return lane.loading ? { ...cached.lane, issues: cached.lane.issues.filter(issue => issue.state !== "closed" || Date.parse(issue.closed_at!) >= now - 30 * 86400000) } : lane;
  });
  const missing = selected.value.filter(name => !usable.has(name));
  const times = selected.value.flatMap(name => usable.has(name) ? [usable.get(name)!.syncedAt] : []);
  refreshed.value = times.length ? Math.min(...times) : null;
  if (missing.length) await refresh(false, true, false, false, missing);
}
async function addPublicRepository() {
  const client = api, run = generation;
  if (!publicMode.value || !client || publicRepoBusy.value) return;
  publicRepoBusy.value = true; publicRepoError.value = "";
  try {
    const repo = await client.publicRepository(publicRepoInput.value);
    if (client !== api || run !== generation || !publicMode.value) return;
    if (!repos.value.some(entry => entry.id === repo.id)) repos.value = [...repos.value, repo];
    if (!pendingSelected.value.includes(repo.full_name)) pendingSelected.value = [...pendingSelected.value, repo.full_name];
    publicRepoInput.value = "";
    await save();
  } catch (cause) { if (run === generation) publicRepoError.value = message(cause); }
  finally { if (run === generation) publicRepoBusy.value = false; }
}
/** Adds someone else's public repository to its own group. Resolves null on success, otherwise the error to show. */
async function addExternalRepository(input: string): Promise<string | null> {
  const client = api, run = generation;
  if (!client || publicMode.value || isDemo.value || !user.value) return t("Något gick fel. Försök igen.");
  try {
    const repo = await client.publicRepository(input);
    if (client !== api || run !== generation) return null;
    const known = (list: readonly Repo[]) => list.some(entry => entry.full_name.toLowerCase() === repo.full_name.toLowerCase());
    if (known(externalRepos.value)) return t("Repositoryt är redan tillagt bland andras publika projekt.");
    if (known(repos.value)) return t("Repositoryt finns redan bland dina egna projekt.");
    if (externalRepos.value.length >= MAX_EXTERNAL_REPOSITORIES) return t("Du kan lägga till högst {count} andra publika projekt.", { count: MAX_EXTERNAL_REPOSITORIES });
    externalRepos.value = [...externalRepos.value, repo];
    repos.value = mergeExternalRepositories(repos.value, externalRepos.value);
    if (picker.value) pendingSelected.value = [...pendingSelected.value, repo.full_name];
    else {
      selected.value = [...selected.value, repo.full_name];
      reconcileSelection();
      save();
      await refresh(false, true);
    }
    if (picker.value) await save();
    return null;
  } catch (cause) {
    return run === generation ? message(cause) : null;
  }
}
function removeExternalRepository(name: string) {
  if (!externalNames.value.has(name)) return;
  externalRepos.value = externalRepos.value.filter(repo => repo.full_name !== name);
  repos.value = repos.value.filter(repo => repo.full_name !== name);
  pendingSelected.value = pendingSelected.value.filter(entry => entry !== name);
  notificationRepos.value = notificationRepos.value.filter(entry => entry !== name);
  hiddenRepos.value = hiddenRepos.value.filter(entry => entry !== name);
  delete rules.value[name];
  if (!selected.value.includes(name)) { save(); return; }
  selected.value = selected.value.filter(entry => entry !== name);
  reconcileSelection();
  save();
  if (picker.value) return; // The picker applies the remaining selection on confirm.
  void refresh(false, true);
}
/** Resolves true when the account connected live; failures are shown in `error` instead of thrown. */
async function connect(token: string, imported?: HandoffSettings, cached?: ContentSnapshot | null): Promise<boolean> {
  if (authBusy.value) return false;
  const signal = sessionLifetime.signal;
  const current = () => !signal.aborted;
  authBusy.value = true;
  error.value = "";
  const previousToken = sessionToken.value;
  const previousLogin = user.value?.login;
  // Set once GitHub accepted the token, so a later board refresh failure still counts as connected.
  let connected = false;
  let ownRepos: Repo[] = [];
  try {
    if (imported && token === sessionToken.value && api && user.value && !isDemo.value) {
      ownRepos = await api.repos();
      if (!current()) return false;
      externalRepos.value = parseExternalRepositories(externalRepos.value, ownRepos);
      const available = mergeExternalRepositories(ownRepos, externalRepos.value);
      repos.value = available;
      catalog.markFresh();
      await applyImportedPreferences(imported, available);
      if (!current()) return false;
      reconcileSelection();
      await refresh(false, true);
      if (!current()) return false;
      return true;
    }
    const next = new GitHub(token);
    // Read before changing any state, so the cached board appears with its settings at once.
    const cachedSettings = cached ? await readSettings(cached.user.login) : null;
    if (!current()) return false;
    if (cached && cachedSettings) {
      generation++;
      next.restoreResponses(cached.responses);
      next.restoreProjectIcons(cached.repos);
      clearClosureFeedback();
      api = next;
      user.value = cached.user;
      sessionToken.value = token;
      const cachedExternal = parseExternalRepositories(cachedSettings.value?.externalRepositories, []);
      const cachedRepos = mergeExternalRepositories(cached.repos, cachedExternal);
      externalRepos.value = cachedExternal;
      repos.value = cachedRepos;
      restorePreferences(cachedRepos, cachedSettings);
      renderLanesGradually();
      measureRender("cache-first-render", nextTick);
      lanes.value = cached.lanes.filter(lane => selected.value.includes(lane.repo.full_name));
      refreshed.value = cached.syncedAt;
      repoSyncedAt.value = {};
      if (cached.syncedAt) markSynced(lanes.value.map(lane => lane.repo.full_name), cached.syncedAt);
      laneFreshness.checked(lanes.value.map(lane => [lane.repo.full_name, lane.error ? 0 : cached.syncedAt || 0] as const));
      showingCache.value = true;
      activity.update(lanes.value, rules.value);
      for (const lane of lanes.value) closureTracker.update(lane);
    }
    const identity = await next.user();
    if (!current()) return false;
    ownRepos = await next.repos();
    if (!current()) return false;
    const liveSettings = cached?.user.login === identity.login ? null : await readSettings(identity.login);
    if (!current()) return false;
    const liveExternal = parseExternalRepositories(liveSettings ? liveSettings.value?.externalRepositories : externalRepos.value, ownRepos);
    const available = mergeExternalRepositories(ownRepos, liveExternal);
    connected = true;
    const credentialChanged = Boolean(previousToken && previousToken !== token);
    const accountChanged = Boolean(previousLogin && previousLogin !== identity.login);
    if (credentialChanged || accountChanged) {
      try {
        await closeActiveNotifications();
        if (!current()) return false;
      } catch {
        // Closing is best-effort and never blocks connect (#312).
      }
    }
    let storageWarning = "";
    // The host owns the credential. Only per-account preferences persist in this WebView.
    if (!booster) {
      try {
        await saveToken(token, signal);
        if (!current()) return false;
        savedSession.value = true;
      } catch (cause) {
        storageWarning = message(cause);
      }
    }
    if (!current()) return false;
    if (!cached) generation++;
    lastSynced.clear();
    lastFullSynced.clear();
    repoBackoff.clear();
    sessionToken.value = token;
    api = next;
    publicMode.value = false; rememberPublicWorkspace(false);
    user.value = identity;
    repos.value = available;
    externalRepos.value = liveExternal;
    catalog.markFresh();
    const sameCachedIdentity = cached?.user.login === identity.login;
    if (!sameCachedIdentity) {
      lanes.value = [];
      selected.value = [];
      rules.value = {};
      notificationRepos.value = [];
      clearClosureFeedback();
    }
    isDemo.value = false;
    tokenPanel.value = false;
    tokenInput.value = "";
    if (sameCachedIdentity) {
      // Revalidate repository access without resetting the already visible layout,
      // read markers or settings the user may have edited while GitHub was slow.
      const accessible = new Set(available.map(repo => repo.full_name));
      selected.value = selected.value.filter(name => accessible.has(name));
      projectOrder.value = reconcileOrder(projectOrder.value, [...accessible]);
      collapsedRepos.value = collapsedRepos.value.filter(name => accessible.has(name));
      hiddenRepos.value = hiddenRepos.value.filter(name => accessible.has(name));
      notificationRepos.value = notificationRepos.value.filter(name => accessible.has(name));
      repositoryColumnLimits.value = Object.fromEntries(Object.entries(repositoryColumnLimits.value).filter(([name]) => accessible.has(name)));
      rules.value = Object.fromEntries(Object.entries(rules.value).filter(([name]) => accessible.has(name)));
    } else restorePreferences(available, liveSettings!);
    // Commit imported settings before their lanes appear, so an immediate reload keeps them.
    if (imported) {
      await applyImportedPreferences(imported, available);
      if (!current()) return false;
    }
    reconcileSelection();
    if (selected.value.length) await refresh(false, true);
    else { picker.value = true; showingCache.value = false; await persistContent(); }
    if (!current()) return false;
    if (storageWarning) error.value = storageWarning;
    return true;
  } catch (e) {
    if (!current()) return false;
    error.value = message(e);
    return connected;
  } finally {
    if (current()) authBusy.value = false;
  }
}
function message(e: unknown) {
  return e instanceof Error ? t(e.message) : t("Något gick fel. Försök igen.");
}
function reconcileSelection() {
  selectionRevision++;
  busy.value = false;
  const accessible = new Set(repos.value.map(repo => repo.full_name));
  selected.value = [...new Set(selected.value)].filter(name => accessible.has(name));
  if (soloRepository.value && !selected.value.includes(soloRepository.value)) soloRepository.value = null;
  lanes.value = selectedLanes(lanes.value, repos.value, selected.value);
  closureTracker.retain(selected.value);
  pendingClosures.retain(selected.value);
  activity.retain(selected.value);
  activityRevision.value++;
  statusTracker.retain(selected.value);
  issueEventTracker.retain(selected.value);
  statusPlayer.clear();
  recentClosures.value = new Set([...recentClosures.value].filter(key => selected.value.some(name => key.startsWith(name + ":"))));
  timedOut.value = timedOut.value.filter(entry => selected.value.includes(entry.repo));
  for (const name of lastSynced.keys()) if (!selected.value.includes(name)) lastSynced.delete(name);
  for (const name of lastFullSynced.keys()) if (!selected.value.includes(name)) lastFullSynced.delete(name);
  repoBackoff.retain(selected.value);
}
/**
 * `activeOnly` is the 15-second tick: one conditional list per repository with active issues (#123).
 * `only` limits a manual run to the repositories whose header status was clicked (#149).
 */
async function refresh(incremental = false, replacePending = false, manual = false, activeOnly = false, only?: readonly string[]): Promise<boolean> {
  if (!api) {
    refreshQueue.clear();
    return false;
  }
  if (refreshQueue.checkBusy(busy.value, { replacePending, manual, only })) {
    return false;
  }
  refreshQueue.setRunning({ incremental, only });
  const client = api, run = generation, selection = selectionRevision;
  const current = () => run === generation && client === api && selection === selectionRevision;
  if (repositoryRequestClient !== client) {
    repositoryRequests.clear();
    repositoryRequestClient = client;
  }
  const reconciled = selectedLanes(lanes.value, repos.value, selected.value);
  if (!sameLaneList(reconciled, lanes.value)) lanes.value = reconciled;
  if (!selected.value.length) {
    busy.value = false;
    showingCache.value = false;
    await persistContent();
    return false;
  }
  busy.value = true;
  if (!activeOnly) error.value = "";
  if ((client.retryAfterMs?.() || 0) > 0) {
    busy.value = false;
    if (incremental) throw new Error(t("Hastighetsbegränsad av GitHub."));
    return false;
  }
  const nowMs = Date.now();
  const visualOrder = groupedLaneOrder(
    projectOrder.value,
    externalRepos.value.map(repo => repo.full_name),
    repos.value.map(repo => repo.full_name),
  );
  const eligible = repos.value.filter(repo => {
    if (!selected.value.includes(repo.full_name)) return false;
    if (only && !only.includes(repo.full_name)) return false;
    const hasActive = lanes.value.some(lane => lane.repo.full_name === repo.full_name && laneHasActiveIssues(lane));
    return repoBackoff.shouldSync(repo.full_name, {
      hasActive,
      reconcile: !activeOnly,
      manual: manual || (only !== undefined && only.includes(repo.full_name)),
    }, nowMs);
  });
  const targets = sortRefreshTargets(eligible, {
    visualOrder,
    getState: repo => {
      const lane = lanes.value.find(l => l.repo.full_name === repo.full_name);
      return {
        fullName: repo.full_name,
        isLoading: !!lane?.loading,
        isHidden: hiddenFromBoard(repo.full_name),
        isCollapsed: collapsedRepos.value.includes(repo.full_name),
        hasActive: lane ? laneHasActiveIssues(lane) : false,
      };
    },
  });
  const result: Lane[] = [];
  let cursor = 0;
  const pendingLanes = new Map<string, Lane>();
  const pendingChecks = new Map<string, number>();
  let updateScheduled = false;

  function flushLanes() {
    updateScheduled = false;
    if (pendingLanes.size) {
      const updates = new Map(pendingLanes);
      pendingLanes.clear();
      boardMoves.arm();
      lanes.value = lanes.value.map(entry => updates.get(entry.repo.full_name) || entry);
    }
    if (pendingChecks.size) {
      const checks = new Map(pendingChecks);
      pendingChecks.clear();
      laneFreshness.checked(checks);
    }
  }

  function queueLaneUpdate(name: string, lane: Lane) {
    pendingLanes.set(name, lane);
    scheduleFlush();
  }
  /** Released together with the lane it vouches for, never while the old issues still show (#553). */
  function queueCheck(name: string, requestedAt: number) {
    if (publicMode.value) return; // Public boards wait for a manual refresh, so nothing would end a wait.
    pendingChecks.set(name, requestedAt);
    scheduleFlush();
  }
  function scheduleFlush() {
    if (!updateScheduled) {
      updateScheduled = true;
      queueMicrotask(() => {
        if (updateScheduled && current()) flushLanes();
      });
    }
  }

  try {
    // A targeted refresh only drops and refetches relations for the repositories it updates (#149).
    if (!incremental) client.invalidateIssueRelations(only);
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, async () => {
      while (cursor < targets.length && current()) {
        const repo = targets[cursor++]!;
        if ((client.retryAfterMs?.() || 0) > 0) break;
        const attemptStarted = Date.now();
        markSyncing(repo.full_name, 1);
        try {
          const repoRules = { ...rules.value[repo.full_name] };
          const key = JSON.stringify([repo.full_name, Object.entries(repoRules).sort(([a], [b]) => a.localeCompare(b))]);
          const loaded = await repositoryRequests.run(key, async () => {
            if (run !== generation || client !== api || !selected.value.includes(repo.full_name)) throw new RepositoryRequestCancelled();
            const started = Date.now();
            const previous = lanes.value.find(lane => lane.repo.full_name === repo.full_name);
            const since = lastSynced.get(repo.full_name);
            const full = !incremental || !previous || previous.loading || previous.error || !since || (lastFullSynced.get(repo.full_name) || 0) <= started - 30 * 60000;
            const lane = full ? await client.lane(repo, repoRules, previous && !previous.loading ? previous : undefined) : await client.syncLane(previous!, repoRules, lastFullSynced.get(repo.full_name)!, { labels: !activeOnly });
            return { lane, started, full };
          });
          if (!current() || !selected.value.includes(repo.full_name)) continue;
          repoBackoff.recordSuccess(repo.full_name);
          lastSynced.set(repo.full_name, loaded.started);
          const syncedAt = Date.now();
          markSynced([repo.full_name], syncedAt);
          if (loaded.full) lastFullSynced.set(repo.full_name, loaded.started);
          // An unchanged sync (e.g. all 304) keeps the shown lane object, so nothing re-renders or is rewritten (#122).
          const shown = pendingLanes.get(repo.full_name) || lanes.value.find(lane => lane.repo.full_name === repo.full_name);
          const synced = withWorkStarts(loaded.lane);
          const lane = sameLaneContent(shown, synced) ? shown : synced;
          if (lane !== shown) pendingClosures.observe(shown, lane, repoRules);
          if (publicMode.value && !lane.loading && !lane.error) publicSnapshots = [...publicSnapshots.filter(entry => entry.lane.repo.full_name !== repo.full_name), { lane, syncedAt }];
          result.push(lane);
          closureFeedback([lane]);
          if (lane !== shown) queueLaneUpdate(repo.full_name, lane);
          queueCheck(repo.full_name, loaded.started);
        } catch (cause) {
          if (!current() || cause instanceof RepositoryRequestCancelled) continue;
          const old = pendingLanes.get(repo.full_name) || lanes.value.find(lane => lane.repo.full_name === repo.full_name);
          // A connection dropped while the page was hidden, frozen or offline is no repository failure
          // (#434): keep the shown lane without backoff; the wake on return or `online` syncs again.
          if (old && !old.loading && isTransientNetworkError(cause) && pageSuspension.interruptedSince(attemptStarted)) continue;
          if ((client.retryAfterMs?.() || 0) === 0) {
            repoBackoff.recordFailure(repo.full_name);
          }
          if (!old || !selected.value.includes(repo.full_name)) continue;
          const reason = message(cause);
          // A repeated identical failure keeps the shown lane instead of rewriting the cache again.
          const failed = !old.loading && old.error === reason ? old : { ...old, loading: false, error: reason };
          result.push(failed);
          if (failed !== old) queueLaneUpdate(repo.full_name, failed);
        } finally {
          markSyncing(repo.full_name, -1);
        }
      }
    }));
    flushLanes();
    if (current()) {
      if (publicMode.value) {
        const times = publicSnapshots.filter(entry => selected.value.includes(entry.lane.repo.full_name)).map(entry => entry.syncedAt);
        refreshed.value = times.length ? Math.min(...times) : null;
      }
      if (!only && result.some(lane => !lane.error)) {
        refreshed.value = Date.now();
        showingCache.value = false;
      }
      await persistContent(incremental);
      const rateLimitDelay = client.retryAfterMs?.() || 0;
      if (incremental && rateLimitDelay > 0) {
        const rateLimitError = result.find(lane => lane.error)?.error || t("Hastighetsbegränsad av GitHub.");
        throw new Error(rateLimitError);
      }
    }
  } finally {
    if (current()) busy.value = false;
  }
  return true;
}

function toggleRepo(name: string) {
  pendingSelected.value = pendingSelected.value.includes(name)
    ? pendingSelected.value.filter((n) => n !== name)
    : [...pendingSelected.value, name];
}
async function applyRepos() {
  // Capture initial/default assignments before changing membership.
  repositoryColors.value = workspaceRepositoryColors.value;
  selected.value = [...pendingSelected.value];
  reconcileSelection();
  picker.value = false;
  save();
  if (publicMode.value) await refreshPublicSelection();
  else await refresh(false, true);
}
function showDemo() {
  cancelAuthentication();
  resetEventHistory();
  timeoutSettings.value = normalizeTimeoutSettings({});
  notificationSounds.value = true;
  repositoryOwnerDisplay.value = "auto";
  permissionAcknowledgements.value = [];
  repositoryColors.value = {};
  boardGrouping.value = defaultBoardGrouping;
  groupOrchestras.value = false; orchestraRepository.value = null;
  listMode.value = false;
  combinedLimits.value = {};
  generation++;
  selectionRevision++;
  repositoryRequests.clear();
  clearClosureFeedback();
  laneFreshness.clear();
  isDemo.value = true;
  columnLimit.value = defaultColumnLimit;
  repositoryColumnLimits.value = {};
  visibleLimit.value = {};
  projectOrder.value = []; externalRepos.value = [];
  collapsedRepos.value = [];
  hideInactiveRepos.value = false;
  inactiveGraceMinutes.value = normalizeInactiveGraceMinutes(undefined);
  hiddenRepos.value = []; revealedRepos.value = []; clickRevealedRepo.value = null; soloRepository.value = null;
  lanes.value = demo();
  refreshed.value = Date.now();
  repoSyncedAt.value = {};
  markSynced(lanes.value.map(lane => lane.repo.full_name), refreshed.value);
  error.value = "";
}
async function confirmLogout() {
  if (logoutBusy.value || authBusy.value) return;
  logoutBusy.value = true;
  try {
    if (!booster) await clearToken();
    try {
      await closeActiveNotifications();
    } catch {
      // Closing is best-effort and never blocks logout (#312).
    }
    logoutPrompt.value = false;
    savedSession.value = false;
    logout();
  } catch (cause) {
    error.value = message(cause);
  } finally {
    logoutBusy.value = false;
  }
}
function logout() {
  cancelAuthentication();
  resetEventHistory();
  try {
    void closeActiveNotifications();
  } catch {
    // Closing is best-effort (#312).
  }
  mobileToolsOpen.value = false;
  rememberPublicWorkspace(false); publicRepoInput.value = ""; publicRepoError.value = ""; publicRepoBusy.value = false;
  timeoutSettings.value = normalizeTimeoutSettings({});
  notificationSounds.value = true;
  repositoryOwnerDisplay.value = "auto";
  settingsAccount = null; publicMode.value = false; publicSnapshots = []; // Encrypted settings stay saved for this account's next sign-in.
  permissionAcknowledgements.value = [];
  repositoryColors.value = {};
  showingCache.value = false;
  cacheWarning.value = "";
  tokenInput.value = "";
  tokenPanel.value = false;
  lastSynced.clear();
  lastFullSynced.clear();
  repoBackoff.clear();
  laneFreshness.clear();
  syncError.value = "";
  sessionToken.value = "";
  handoffOpen.value = false;
  generation++;
  selectionRevision++;
  repositoryRequests.clear();
  clearClosureFeedback();
  notificationRepos.value = [];
  notificationPending.value = null;
  api = null;
  user.value = null;
  lanes.value = [];
  repos.value = [];
  selected.value = [];
  projectOrder.value = []; externalRepos.value = [];
  collapsedRepos.value = [];
  hideInactiveRepos.value = false;
  inactiveGraceMinutes.value = normalizeInactiveGraceMinutes(undefined);
  hiddenRepos.value = []; revealedRepos.value = []; clickRevealedRepo.value = null; soloRepository.value = null;
  layoutAnnouncement.value = "";
  rules.value = {};
  columnLimit.value = defaultColumnLimit;
  repositoryColumnLimits.value = {};
  visibleLimit.value = {};
  isDemo.value = false;
  busy.value = false;
  error.value = "";
  query.value = "";
  currentView.value = "overview";
  history.replaceState(null, "", "#overview");
  boardGrouping.value = defaultBoardGrouping;
  groupOrchestras.value = false; orchestraRepository.value = null;
  listMode.value = false;
  combinedLimits.value = {};
  repositoryQueries.value = {};
  picker.value = false;
  editing.value = null;
  refreshed.value = null;
  repoSyncedAt.value = {};
}
async function oauth() {
  try {
    error.value = "";
    await login();
  } catch (e) {
    error.value = message(e);
  }
}
function editRules(lane: Lane) {
  if (notificationPending.value === null && notificationNoticeRepo.value !== lane.repo.full_name) notificationNotice.value = "";
  editing.value = lane.repo.full_name;
  rules.value[lane.repo.full_name] ||= {};
}
async function applyRules(): Promise<boolean> {
  editing.value = null;
  save();
  if (refreshQueue.applyRules(busy.value)) return false;
  return await refresh();
}
let previousFocus: HTMLElement | null = null;
const pickerDialog = ref<HTMLElement | null>(null);
const rulesDialog = ref<HTMLElement | null>(null);
const modalOpen = computed(() => picker.value || Boolean(editing.value));
const openModal = () => (picker.value ? pickerDialog.value : editing.value ? rulesDialog.value : null);
function modalFocusables(dialog: HTMLElement) {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      "button, input, select, textarea, a[href], [tabindex]:not([tabindex='-1'])",
    ),
  ).filter(
    (node) =>
      !(node as HTMLButtonElement).disabled &&
      !node.closest("[inert], dialog:not([open])") &&
      node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility !== "hidden",
  );
}
watch(modalOpen, async (open) => {
  if (open) {
    previousFocus = document.activeElement as HTMLElement;
    await nextTick();
    document.body.style.overflow = "hidden";
    const dialog = openModal();
    if (dialog) modalFocusables(dialog)[0]?.focus();
  } else {
    document.body.style.overflow = "";
    const target = previousFocus;
    previousFocus = null;
    if (target?.isConnected) target.focus();
  }
});
function closeModal() {
  if (editing.value) void applyRules();
  else if (picker.value) picker.value = false;
}
function trapFocus(event: KeyboardEvent) {
  if (event.key === "Escape" && mobileSidebarOpen.value) {
    event.preventDefault();
    closeMobileSidebar();
    return;
  }
  if (!modalOpen.value) return;
  const dialog = openModal();
  if (!dialog) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key !== "Tab") return;
  const nodes = modalFocusables(dialog);
  const first = nodes[0],
    last = nodes.at(-1);
  const active = document.activeElement;
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  if (!active || !dialog.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
onMounted(() => document.addEventListener("keydown", trapFocus));
const removeTouchZoomGuard = shallowRef<() => void>();
onMounted(() => { removeTouchZoomGuard.value = installTouchZoomGuard(); });
onUnmounted(() => removeTouchZoomGuard.value?.());
onUnmounted(() => document.removeEventListener("keydown", trapFocus));
// Board full screen (#468): an in-page layout mode (not the browser Fullscreen API). It hides
// the top bar, overview summary and sidebar; the sidebar stays reachable as an overlay through
// an edge handle. The html class lets the sibling sidebar/backdrop react. The choice is a
// non-private layout flag kept in localStorage (#477) so it survives iOS reloading the app
// after an app switch; it only applies while the Overview board or the Orchestras page (#548) is
// shown, so startup restore (workspace not yet open) neither shows nor clears it.
const BOARD_FULLSCREEN_KEY = "board-fullscreen";
function readBoardFullscreen() {
  try { return localStorage.getItem(BOARD_FULLSCREEN_KEY) === "1"; } catch { return false; }
}
const boardFullscreenChosen = ref(readBoardFullscreen());
function chooseBoardFullscreen(on: boolean) {
  boardFullscreenChosen.value = on;
  try {
    if (on) localStorage.setItem(BOARD_FULLSCREEN_KEY, "1");
    else localStorage.removeItem(BOARD_FULLSCREEN_KEY);
  } catch { /* The choice still applies for this visit. */ }
}
const boardFullscreen = computed(() => boardFullscreenChosen.value && workspaceOpen.value && currentView.value !== "statistics");
const fullscreenButton = ref<InstanceType<typeof FullscreenToggle> | null>(null);
const orchestrasFullscreenButton = ref<InstanceType<typeof FullscreenToggle> | null>(null);
function fullscreenButtonTop(): number | undefined {
  return (currentView.value === "orchestras" ? orchestrasFullscreenButton : fullscreenButton).value?.$el.getBoundingClientRect().top;
}
async function setBoardFullscreen(on: boolean) {
  if (boardFullscreen.value === on) return;
  const before = fullscreenButtonTop();
  closeMobileSidebar();
  chooseBoardFullscreen(on);
  await nextTick();
  const after = fullscreenButtonTop();
  // Keep the toolbar at the same place on screen so the board does not jump; on exit keep it
  // below the sticky top bar that reappears.
  const clear = on ? 0 : (topbar.value?.offsetHeight ?? 0) + 8;
  if (before !== undefined && after !== undefined) {
    const shift = after - Math.max(before, clear);
    if (shift) window.scrollBy({ top: shift, behavior: "instant" });
  }
}
async function toggleFullscreenSidebar() {
  if (mobileSidebarOpen.value) { closeMobileSidebar(); return; }
  openMobileSidebar();
  await nextTick();
  // Desktop overlays have no drawer close button; move focus to the first visible sidebar control.
  if (!sidebarElement.value?.contains(document.activeElement))
    Array.from(sidebarElement.value?.querySelectorAll<HTMLElement>("a[href], button") ?? []).find(node => node.getClientRects().length)?.focus();
}
function exitFullscreenOnEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || !boardFullscreen.value || modalOpen.value) return;
  if (document.querySelector("dialog[open], [aria-modal='true']")) return;
  event.preventDefault();
  void setBoardFullscreen(false);
}
// Opening Statistics ends full screen as before; a closed workspace only hides it.
watch(currentView, (view) => { if (view === "statistics") chooseBoardFullscreen(false); });
watch(boardFullscreen, (on) => document.documentElement.classList.toggle("board-fullscreen", on), { immediate: true });
onMounted(() => document.addEventListener("keydown", exitFullscreenOnEscape));
onUnmounted(() => {
  document.removeEventListener("keydown", exitFullscreenOnEscape);
  document.documentElement.classList.remove("board-fullscreen");
});
function laneHasActiveIssues(lane: Lane) {
  return lane.issues.some(
    (issue) =>
      column(issue, rules.value[lane.repo.full_name]) === "progress" &&
      (!hideCoordination.value || !isCoordination(issue)),
  );
}
const sync = createIssueSync({
  canSync: () =>
    Boolean(api) &&
    loggedIn.value &&
    selected.value.length > 0 &&
    !authBusy.value &&
    !restoring.value &&
    !picker.value &&
    !editing.value &&
    navigator.onLine,
  hidden: () => document.hidden,
  hasActiveIssues: () =>
    (lanes.value.some(laneHasActiveIssues) || selected.value.some(name => repoBackoff.isDue(name))),
  refreshActive: () => refresh(true, false, false, true),
  reconcile: () => refresh(true),
  retryAfterMs: () => api?.retryAfterMs(),
  onError: (cause) => {
    syncError.value = message(cause);
  },
  onSuccess: () => {
    syncError.value = "";
  },
});
// Background statistics (#135): fill the encrypted statistics cache in idle portions; the module
// and collector load on demand, and board sync, restoration and the Statistics view take priority.
let statisticsBackground: import("./lib/statistics-background").StatisticsBackground | null = null;
let statisticsBackgroundRun = 0;
/** Repository issue events from the session's statistics, kept in memory only (#141). */
const workEvents = new Map<string, readonly RepositoryIssueEvent[]>();
/** Closed issues' work starts derived from already fetched statistics events, without requests (#141). */
function withWorkStarts(lane: Lane): Lane {
  const events = workEvents.get(lane.repo.full_name);
  return events && !lane.loading ? deriveWorkStarts(lane, events, { ...rules.value[lane.repo.full_name] }) : lane;
}
/** Who closed what per repository (#544): loaded while the Orchestras page is open; memory only. */
const orchestraHistories = shallowRef<ReadonlyMap<string, OrchestraHistory>>(new Map());
const orchestraHistoryLoading = ref(false);
let orchestraEvents: OrchestraEvents | null = null;
async function refreshOrchestraEvents() {
  const events = orchestraEvents;
  if (!events || currentView.value !== "orchestras") return;
  const repositories = contentLanes.value.map(lane => lane.repo.full_name);
  // Only a first load hides the counts; later ones update them in place.
  if (repositories.some(name => !orchestraHistories.value.has(name))) orchestraHistoryLoading.value = true;
  await events.refresh(repositories);
  if (events === orchestraEvents) orchestraHistoryLoading.value = false;
}
function statisticsCollected(data: import("./lib/statistics").StatisticsData) {
  if (data.events) orchestraEvents?.seed(data.repository, data.events.data as RepositoryIssueEvent[], data.events.complete, data.events.fetchedAt);
  if (!data.events?.data.length) return;
  workEvents.set(data.repository, data.events.data as RepositoryIssueEvent[]);
  if (!selected.value.includes(data.repository)) return;
  let changed = false;
  const next = lanes.value.map(lane => {
    if (lane.repo.full_name !== data.repository) return lane;
    const derived = withWorkStarts(lane);
    changed ||= derived !== lane;
    return derived;
  });
  if (changed) { lanes.value = next; void persistContent(true); }
}
function restartStatisticsBackground() {
  const run = ++statisticsBackgroundRun;
  statisticsBackground?.stop(); statisticsBackground = null;
  workEvents.clear(); orchestraHistories.value = new Map(); orchestraHistoryLoading.value = false;
  orchestraEvents?.dispose(); orchestraEvents = null;
  const client = api, token = sessionToken.value;
  if (!client || !token || !user.value || isDemo.value) return;
  orchestraEvents = new OrchestraEvents(client, (repository, history) => { orchestraHistories.value = new Map(orchestraHistories.value).set(repository, history); });
  void refreshOrchestraEvents();
  void import("./lib/statistics-background").then(({ StatisticsBackground }) => {
    if (run !== statisticsBackgroundRun || client !== api || token !== sessionToken.value) return;
    statisticsBackground = new StatisticsBackground({
      client, token,
      repositories: () => statisticsRepositories.value.filter((repo, index) => !statisticsRepositoryCollapsed(statisticsPreferences.value, repo.full_name, index)).map(repo => repo.full_name),
      busy: () => busy.value || restoring.value || authBusy.value || logoutBusy.value || picker.value || editing.value !== null,
      allowed: () => client === api && token === sessionToken.value && !isDemo.value && currentView.value !== "statistics",
      collected: data => { if (run === statisticsBackgroundRun && client === api) statisticsCollected(data); },
    });
    statisticsBackground.start();
  }, () => undefined);
}
watch([sessionToken, () => user.value?.login, isDemo], restartStatisticsBackground);
// Each board sync is also the page's chance to fetch newer events; it does so at most every five minutes.
watch([currentView, contentLanes], () => void refreshOrchestraEvents());
// Statistics the view collected reach the board's work starts as soon as the board is back (#148).
watch(currentView, (view, previous) => { if (previous === "statistics" && view !== "statistics") statisticsBackground?.wake(); });
function handleRefreshShortcut(event: KeyboardEvent) {
  if ((!loggedIn.value && !publicMode.value) || isDemo.value || event.defaultPrevented || !isDataRefreshShortcut(event)) return;
  // Prevent document reload even while a fetch is already running.
  event.preventDefault();
  if (!event.repeat && !authBusy.value) {
    void loadProjectIcons(selected.value);
    void refresh(false, false, true);
  }
}
function resumeStatusAudio(event: Event) {
  if (event.isTrusted && notificationSounds.value && notificationRepos.value.some(notificationsEnabled)) void statusPlayer.unlock();
}
// The header stays sticky (#145, #153); its measured height keeps anchor jumps clear of it.
const topbar = ref<HTMLElement | null>(null);
let topbarObserver: ResizeObserver | undefined;
onMounted(() => {
  if (topbar.value && typeof ResizeObserver !== "undefined") {
    topbarObserver = new ResizeObserver(() => {
      if (topbar.value) document.documentElement.style.setProperty("--topbar-height", `${topbar.value.offsetHeight}px`);
    });
    topbarObserver.observe(topbar.value);
  }
});
onUnmounted(() => topbarObserver?.disconnect());
// #534: in BoosterAI a List board wider than the pane scrolls the document beside the fixed sidebar. The rest of the page
// stays in view (#536): the workspace grows with the board, and its other parts are sticky at the pane's visible width.
const hostWideBoard = computed(() => !!booster && workspaceOpen.value && currentView.value === "overview" && swimlanes.value && listMode.value && contentLanes.value.length > 0);
const mainElement = ref<HTMLElement | null>(null);
// The sticky toolbar is its own layer, so the full-screen handle on the pane's edge leaves it to stay above the open sidebar.
const handleBesideSidebar = ref(false);
let boardInsetObserver: ResizeObserver | undefined;
function updateBoardInset() {
  const main = mainElement.value;
  if (!booster || !main) return;
  const root = document.documentElement, style = getComputedStyle(main);
  const left = Math.round(main.getBoundingClientRect().left + window.scrollX), width = root.clientWidth - left;
  const paddingLeft = parseFloat(style.paddingLeft), paddingRight = parseFloat(style.paddingRight);
  root.style.setProperty("--host-workspace-left", `${left}px`);
  root.style.setProperty("--host-workspace-width", `${width}px`);
  root.style.setProperty("--host-board-left", `${left + paddingLeft}px`);
  root.style.setProperty("--host-board-width", `${width - paddingLeft - paddingRight}px`);
  handleBesideSidebar.value = hostWideBoard.value && matchMedia("(min-width: 651px) and (min-height: 501px)").matches;
}
// The sidebar's width follows the pane's width and full screen. Observing main as well would loop: it grows with the values set here.
onMounted(() => {
  if (!booster || typeof ResizeObserver === "undefined") return;
  boardInsetObserver = new ResizeObserver(updateBoardInset);
  boardInsetObserver.observe(document.documentElement);
  // Before the other observers measure; the observer above catches the rest, such as a vertical scrollbar.
  window.addEventListener("resize", updateBoardInset);
});
watch([boardFullscreen, hostWideBoard], updateBoardInset, { flush: "post" });
onUnmounted(() => { boardInsetObserver?.disconnect(); window.removeEventListener("resize", updateBoardInset); });
onMounted(() => {
  sync.start();
  window.addEventListener("hashchange", navigateWorkspace);
  document.addEventListener("keydown", handleRefreshShortcut);
  document.addEventListener("pointerdown", resumeStatusAudio, { passive: true });
  document.addEventListener("keydown", resumeStatusAudio);
});

onUnmounted(() => {
  clearRepositoryHighlight();
  clearTimeout(activityTimer);
  clearTimeout(timeoutTimer);
  sync.stop();
  statisticsBackgroundRun++; statisticsBackground?.stop();
  window.removeEventListener("hashchange", navigateWorkspace);
  document.removeEventListener("keydown", handleRefreshShortcut);
  document.removeEventListener("pointerdown", resumeStatusAudio);
  document.removeEventListener("keydown", resumeStatusAudio);
  clearClosureFeedback();
});
onMounted(async () => {
  // A rejected handoff or OAuth link must not hide a saved session: remember its error,
  // restore the saved board as usual and show the error over it.
  let linkError = "";
  try {
    if (booster) {
      // Never restore another account from the browser, even after a timeout.
      const token = await requestBoosterToken(booster);
      if (token) await connect(token);
      else error.value = t("Inloggningen från BoosterAI uteblev. Öppna rutan igen.");
      return;
    }
    // Remove recognized credential fragments before authentication or network calls.
    let incoming: ReturnType<typeof consumeHandoff> = null;
    try { incoming = consumeHandoff(); } catch (e) { linkError = message(e); }
    if (incoming) {
      let remembered: string | null = null, vaultError: unknown;
      try { remembered = await loadToken(); } catch (e) { vaultError = e; }
      if (remembered === incoming.token || (!remembered && !vaultError)) {
        if (await connect(incoming.token, incoming) || !remembered) return;
        // The saved token itself failed to connect live; fall back to its cached board.
        linkError = error.value;
        savedSession.value = true;
        await connect(remembered, undefined, await readSnapshot(remembered));
        return;
      }
      savedSession.value = true;
      const snapshot = remembered ? await readSnapshot(remembered) : null;
      let confirmed = false, lookupError = "";
      try {
        const current = snapshot?.user.login ?? (remembered ? (await new GitHub(remembered).user().catch(() => null))?.login ?? null : null);
        confirmed = await confirmAccountSwitch(current, incoming.token);
      } catch (e) {
        lookupError = message(e);
      }
      if (confirmed) {
        if (await connect(incoming.token, incoming)) return;
        linkError = error.value;
      }
      if (remembered) await connect(remembered, undefined, snapshot);
      else if (!linkError) error.value = message(vaultError);
      if (lookupError && !error.value) error.value = lookupError;
      return;
    }
    // callback() scrubs ?code/?error from the address before its token exchange or any failure.
    let oauthToken: string | null = null;
    try { oauthToken = await callback(); } catch (e) { linkError ||= message(e); }
    if (oauthToken) {
      if (await connect(oauthToken)) return;
      linkError = error.value;
    }
    if (publicWorkspaceRemembered()) await openPublicWorkspace();
    else {
      const remembered = await loadToken();
      if (remembered) {
        savedSession.value = true;
        await connect(remembered, undefined, await readSnapshot(remembered));
      }
    }
  } catch (e) {
    if (e instanceof VaultError) savedSession.value = true;
    error.value = message(e);
  } finally {
    // A genuine restore error takes precedence; otherwise the link error stays visible.
    if (linkError && !error.value) error.value = linkError;
    restoring.value = false;
  }
});
</script>
<template>
  <aside id="app-sidebar" ref="sidebarElement" class="sidebar" :class="{ 'sidebar-mobile-open': mobileSidebarOpen }">
    <button
      type="button"
      class="sidebar-mobile-close"
      :aria-label="t('Stäng meny')"
      @click="closeMobileSidebar"
    >
      <X :size="20" aria-hidden="true" />
    </button>
    <a class="brand" href="." :aria-label="t('Issueflow startsida')" @click="closeMobileSidebar"
      ><span class="brand-icon"><Layers3 :size="23" /></span
      ><span class="brand-copy"
        >issueflow<span class="brand-dot">.</span
        ><small>{{ t("AI-agenter · GitHub-issues") }}</small></span
      ></a
    ><!-- Deliberate brand/section caption (#315) --><span class="nav-caption">WORKSPACE</span>
    <nav class="workspace-navigation">
    <a class="nav-item" :class="{ active: currentView === 'overview' }" href="#overview" :aria-label="t('Översikt')" aria-describedby="overview-unread-count"
      :aria-current="workspaceOpen && currentView === 'overview' ? 'page' : undefined" @click="closeMobileSidebar">
      <LayoutDashboard :size="20" /> {{ t("Översikt") }}
      <span id="overview-unread-count" class="nav-count" :title="t('{count} olästa händelser', { count: unreadOverviewCount })" :aria-label="t('{count} olästa händelser', { count: unreadOverviewCount })">{{ unreadOverviewCount }}</span>
    </a>
    <a v-if="workspaceOpen" class="nav-item orchestras-nav" :class="{ active: currentView === 'orchestras' }" href="#orchestras"
      :aria-label="t('Orkestrar')" :title="t('Orkestrar')" :aria-current="currentView === 'orchestras' ? 'page' : undefined" @click="closeMobileSidebar">
      <Music :size="20" /><span>{{ t("Orkestrar") }}</span>
    </a>
    <a v-if="workspaceOpen" class="nav-item statistics-nav" :class="{ active: currentView === 'statistics' }" href="#statistics"
      :aria-label="t('Statistik')" :title="t('Statistik')" :aria-current="currentView === 'statistics' ? 'page' : undefined" @click="closeMobileSidebar">
      <Activity :size="20" /><span>{{ t("Statistik") }}</span>
    </a>
    </nav>
    <SidebarRepositories
      :statistics="currentView === 'statistics'"
      :repos="sidebarRepos"
      :repository-colors="workspaceRepositoryColors"
      :selected-repository="currentView === 'overview' && boardGrouping === 'none' ? selectedCombinedRepository : null"
      :can-select="loggedIn || publicMode"
      :restoring="restoring && !workspaceOpen"
      :hide-inactive="hideInactiveRepos"
      :inactivity-now="inactivityNow" :inactive-grace-ms="inactiveGraceMs"
      :visibility="repositoryVisibilities"
      :solo-repository="activeSoloRepository"
      @update:hide-inactive="setHideInactiveRepos"
      @toggle-visibility="toggleRepositoryVisibility"
      @toggle-solo="toggleSoloRepository"
      @select="picker = true; closeMobileSidebar()"
      @interest="refreshStaleRepository"
      @activate="activateSidebarRepository($event); closeMobileSidebar()"
    />
    <SidebarVersion ref="sidebarVersion" :available="updateAvailable" :checked="updateChecked" :checking="updateChecking"
      @release-notes="openReleaseNotes()" @open-update="openUpdateDialog" />
    <a class="sidebar-footer" title="Olof Wingren · MIT License" href="https://github.com/solwation/github-dashboard/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">
      <Github :size="16" aria-hidden="true" />
      <span class="sidebar-credits">
        <span>Olof Wingren</span>
        <small class="sidebar-license-label">MIT License</small>
      </span>
      <ExternalLink class="sidebar-footer-open" :size="12" aria-hidden="true" />
    </a>
  </aside>
  <div
    v-if="mobileSidebarOpen"
    class="sidebar-backdrop"
    @click="closeMobileSidebar"
    aria-hidden="true"
  ></div>
  <div id="board-fullscreen-handle-slot"></div>
  <div class="workspace" :class="{ 'host-wide-board': hostWideBoard }" :style="hostWideBoard ? { '--project-count': contentLanes.length } : undefined">
    <header v-show="!boardFullscreen" ref="topbar" class="topbar">
      <button type="button" class="mobile-drawer-opener" :aria-label="t('Öppna vänstermeny')" :title="t('Öppna vänstermeny')"
        aria-controls="app-sidebar" :aria-expanded="mobileSidebarOpen" @click="openMobileSidebar"><PanelLeft :size="20" aria-hidden="true" /></button>
      <div class="breadcrumb">
        <!-- Deliberate brand/workspace breadcrumb context (#315) -->
        <span class="breadcrumb-context">Workspace <i>/</i></span><strong>{{ !workspaceOpen || currentView === "overview" ? t("Översikt") : currentView === "statistics" ? t("Statistik") : t("Orkestrar") }}</strong>
      </div>
      <nav class="mobile-navigation" :aria-label="t('Navigering')">
        <a href="#overview" :aria-label="t('Översikt')" :title="t('Översikt')" :aria-current="workspaceOpen && currentView === 'overview' ? 'page' : undefined"><LayoutDashboard :size="20" /></a>
        <a v-if="workspaceOpen" href="#orchestras" :aria-label="t('Orkestrar')" :title="t('Orkestrar')" :aria-current="currentView === 'orchestras' ? 'page' : undefined"><Music :size="20" /></a>
        <a v-if="workspaceOpen" href="#statistics" :aria-label="t('Statistik')" :title="t('Statistik')" :aria-current="currentView === 'statistics' ? 'page' : undefined"><Activity :size="20" /></a>
        <button type="button" class="mobile-search-link" :aria-label="t('Sök issues')" :title="t('Sök issues')" @click="openIssueSearch"><Search :size="20" /></button>
        <button v-if="workspaceOpen && currentView === 'overview'" ref="mobileBoardNavigatorButton" type="button" class="mobile-search-link mobile-board-navigator-toggle"
          :aria-label="t('Hoppa till repository eller status')" :title="t('Hoppa till repository eller status')"
          aria-controls="mobile-board-navigator" :aria-expanded="mobileBoardNavigatorOpen"
          @click="mobileBoardNavigatorOpen = !mobileBoardNavigatorOpen" @keydown.esc.prevent="closeMobileBoardNavigator(true)"><ChevronDown :size="20" /></button>
      </nav>
      <div v-if="workspaceOpen && currentView === 'overview' && mobileBoardNavigatorOpen" id="mobile-board-navigator" class="mobile-board-navigator"
        role="group" :aria-label="t('Snabbnavigering mellan repositories och status')" @keydown.esc.prevent="closeMobileBoardNavigator(true)">
        <label v-if="groupedByRepository" class="mobile-board-repository">
          <span>{{ t("Välj repository") }}</span>
          <select v-model="mobileNavigationRepository" :aria-label="t('Välj repository')">
            <option v-for="lane in contentLanes" :key="lane.repo.full_name" :value="lane.repo.full_name">{{ lane.repo.full_name }}</option>
          </select>
        </label>
        <p class="mobile-board-navigator-caption">{{ groupedByRepository ? t("Välj status") : t("Status i alla repositories") }}</p>
        <div class="mobile-board-statuses" role="group" :aria-label="t('Statusgrupper')">
          <button v-for="status in mobileNavigationStatuses" :key="status.key" type="button" class="mobile-board-status"
            :disabled="status.count === 0"
            :aria-label="t(status.count === 1 ? '{status}, {count} ärende' : '{status}, {count} ärenden', { status: status.label, count: status.count })"
            @click="navigateToBoardStatus(status.key)">
            <span>{{ status.label }}</span><span class="mobile-board-status-count">{{ status.count }}</span>
          </button>
        </div>
      </div>
      <button type="button" class="icon-button event-history-toggle" aria-haspopup="dialog" :aria-description="eventBadgeSeverity ? t(eventBadgeSeverity === 'error' ? 'Fel' : eventBadgeSeverity === 'warning' ? 'Varning' : 'Information') : undefined" :aria-label="t('Händelsehistorik') + (unseenEvents ? ', ' + t(unseenEvents === 1 ? 'En oläst händelse' : '{count} olästa händelser', { count: unseenEvents }) : '')" :title="t('Händelsehistorik')" @click="openEventHistory()">
        <Bell :size="20" aria-hidden="true" /><span v-if="unseenEvents" class="event-unseen-badge" :data-severity="eventBadgeSeverity" aria-hidden="true">{{ unseenEvents > 99 ? '99+' : unseenEvents }}</span>
      </button>
      <div class="mobile-tools" :class="{ 'mobile-tools-open': mobileToolsOpen }">
      <!-- Phones hide the sidebar, so its update badge is repeated beside the menu (#270). -->
      <button v-if="updateAvailable" ref="mobileUpdateBadge" type="button" class="mobile-update-badge" aria-haspopup="dialog"
        :aria-label="t('Ny uppdatering tillgänglig')" :title="t('Ny uppdatering tillgänglig')" @click="openUpdateDialog"><span aria-hidden="true">!</span></button>
      <button class="mobile-menu-button" aria-controls="mobile-tools-menu" :aria-expanded="mobileToolsOpen" :title="t('Meny')" @click="mobileToolsOpen = !mobileToolsOpen"><Menu :size="20" aria-hidden="true" /><span class="mobile-menu-label">{{ t("Meny") }}</span></button>
      <div id="mobile-tools-menu" class="topbar-right">
        <LanguageSettings v-model:hide-coordination="hideCoordination" v-model:repository-owner-display="repositoryOwnerDisplay" :repositories="sidebarRepos" :visibility="repositoryVisibilities" @toggle-visibility="toggleRepositoryVisibility" :hide-inactive="hideInactiveRepos" @update:hide-inactive="setHideInactiveRepos" :inactive-grace-minutes="inactiveGraceMinutes" :inactivity-now="inactivityNow" @update:inactive-grace-minutes="setInactiveGraceMinutes" :add-external="loggedIn && !publicMode ? addExternalRepository : undefined" @remove-external="removeExternalRepository" @reorder="reorderProject" :notification-sounds="notificationSounds" @update:notification-sounds="setNotificationSounds" :timeout-enabled="timeoutSettings.timeoutEnabled" @update:timeout-enabled="setTimeoutEnabled" :timeout-overrun-percent="timeoutSettings.timeoutOverrunPercent" @update:timeout-overrun-percent="setTimeoutOverrunPercent" :column-limit="columnLimit" :can-edit-limit="workspaceOpen" @update:column-limit="setColumnLimit" :permissions="permissionReport" :permissions-session="generation" :permission-acknowledgements="permissionAcknowledgements" @update:permission-acknowledgements="setPermissionAcknowledgements" :permissions-checking="permissionsChecking" :can-check-permissions="loggedIn"
          :can-scan="loggedIn && !booster" @scan="scannerOpen = true" @open-updates="openUpdateDialog" @check-permissions="refreshPermissions()" @refresh-permissions="refreshPermissions(true)" />
        <InstallApp v-if="!booster" />
        <button
          v-if="user && sessionToken && !booster"
          class="button small handoff-button"
          :aria-label="t('Öppna på mobilen')"
          :title="t('Öppna på mobilen')"
          @click="handoffOpen = true"
        >
          <QrCode :size="16" /><span>{{ t("Öppna på mobilen") }}</span>
        </button>
        <span class="connection" :class="{ connected: loggedIn }" :title="connectionLabel"
          ><i :class="{ connected: loggedIn }" aria-hidden="true" /><span class="connection-label">{{ connectionLabel }}</span></span
        ><template v-if="!publicMode && (user || savedSession)"
          ><img v-if="user" :src="user.avatar_url" alt="" class="avatar" :title="`${user.login} · ${connectionLabel}`" /><span class="account-context"><span class="username" v-if="user">{{ user.login }}</span><span class="account-timezone">{{ accountTimeZone }}</span></span
          ><button
            v-if="!booster"
            class="icon-button"
            @click="logoutPrompt = true"
            :disabled="authBusy || restoring"
            :aria-label="t('Logga ut')"
            :title="t('Logga ut')"
          >
            <LogOut :size="16" /><span class="mobile-account-label">{{ t("Logga ut") }}</span></button></template
        ><template v-else-if="publicMode"><span class="account-context"><span class="account-timezone">{{ accountTimeZone }}</span></span><button class="button small" @click="logout">{{ t("Lämna publik vy") }}</button></template
        ><template v-else-if="isDemo"><span class="account-context"><span class="account-timezone">{{ accountTimeZone }}</span></span><button class="button small" @click="logout">
          {{ t("Till inloggning") }}
        </button></template>
      </div>
      </div>
    </header>
    <main ref="mainElement" :id="workspaceOpen ? currentView : 'overview'" tabindex="-1">
      <div v-if="cacheWarning" class="notice" role="status">{{ t("Innehållscachen kunde inte sparas. Översikten fungerar, men nästa start kan behöva hämta innehållet igen.") }} {{ t(cacheWarning) }}</div>
      <div
        v-if="notificationNotice && !editing"
        class="notice notification-notice"
        role="status"
      >
        <span>{{ notificationNotice }}</span
        ><button
          class="icon-button"
          :aria-label="t('Stäng notismeddelande')"
          :title="t('Stäng notismeddelande')"
          @click="notificationNotice = ''"
        >
          <X :size="16" />
        </button>
      </div>
      <div v-if="error" class="notice error" role="alert">
        {{ error
        }}<button
          class="icon-button"
          :aria-label="t('Stäng felmeddelande')"
          :title="t('Stäng felmeddelande')"
          @click="error = ''"
        >
          <X :size="16" />
        </button>
      </div>
      <div v-if="restoring && !workspaceOpen" class="startup-placeholder" aria-hidden="true"><span class="skeleton short" /><span class="skeleton" /><span class="skeleton" /></div>
      <template v-else-if="booster && !workspaceOpen"></template>
      <template v-else-if="!workspaceOpen"
        ><div class="welcome">
          <span class="eyebrow"
            ><span class="repo-dot" />
            {{ t("DINA AGENTER. DITT FLÖDE.") }}</span
          >
          <h1>
            {{ t("Följ dina AI-agenter.") }}<br /><span>{{
              t("Via GitHub-issues.")
            }}</span>
          </h1>
          <p>
            {{
              t(
                "En samlad överblick över vad agenterna planerar, arbetar med och har slutfört i dina repositories. Fungerar även för issues du arbetar med själv.",
              )
            }}
          </p>
          <div class="welcome-actions">
            <button v-if="oauthReady" class="button primary" @click="oauth">
              <Github :size="16" /> {{ t("Logga in med GitHub") }}
              <ArrowRight :size="16" /></button
            ><button v-else class="button primary" @click="tokenPanel = true">
              <Github :size="16" /> {{ t("Anslut GitHub") }}
              <ArrowRight :size="16" /></button
            ><button class="button" :disabled="authBusy || restoring" @click="scannerOpen = true">
              <QrCode :size="16" />{{ t("Logga in med QR-kod") }}
            </button><button class="button" :disabled="authBusy || restoring" @click="openPublicWorkspace">{{ t("Följ publika repositories") }}</button><button class="button" @click="showDemo">
              {{ t("Utforska en demo") }} <ArrowRight :size="16" />
            </button>
          </div>
          <p class="privacy-note">
            {{
              t(
                "Dina issues hämtas direkt från GitHub. Inga projektdata sparas på en server.",
              )
            }}
          </p>
          <form
            v-if="tokenPanel"
            class="token-form"
            @submit.prevent="connect(tokenInput.trim())"
          >
            <label for="token">GitHub personal access token</label>
            <p>
              {{
                t(
                  "Använd en fine-grained token med läsrättighet till Issues och Metadata för de repositories du vill följa. Tokenen sparas krypterat i webbläsarens databas (IndexedDB) tills du loggar ut.",
                )
              }}
            </p>
            <p>
              {{
                t(
                  "För commit-information och bilder i privata projekt behövs även Contents: Read-only samt Pull requests.",
                )
              }}
            </p>
            <input
              id="token"
              v-model="tokenInput"
              type="password"
              required
              autocomplete="off"
              spellcheck="false"
              placeholder="github_pat_…"
            /><button
              class="button primary"
              :disabled="authBusy || !tokenInput.trim()"
            >
              {{ authBusy ? t("Ansluter…") : t("Anslut konto") }}</button
            ><a
              href="https://github.com/settings/personal-access-tokens/new"
              target="_blank"
              rel="noopener noreferrer"
              >{{ t("Skapa en token") }} <ExternalLink :size="13"
            /></a>
          </form>
          <button
            v-if="oauthReady && !tokenPanel"
            class="text-button"
            @click="tokenPanel = true"
          >
            {{ t("Använd en personal access token") }}
          </button>
        </div>
        <div class="intro-board" :aria-label="t('Så fungerar dashboarden')">
          <div v-for="(col, i) in columns" :key="col.key" class="intro-column">
            <span class="column-heading"
              ><i :class="col.key" />{{ col.title }}</span
            >
            <div class="illustration-card" :class="col.key">
              <span class="skeleton short" /><strong>{{
                [
                  t("Nästa stora idé"),
                  t("Något bra är på gång"),
                  t("Ännu ett steg framåt"),
                ][i]
              }}</strong
              ><span class="skeleton" /><span class="intro-tag">{{
                [t("Prioriterat & redo"), "◷ 1h 24m", t("✓ Klart för idag")][i]
              }}</span>
            </div>
            <span class="intro-description">{{
              [
                t("Ditt nästa steg, i rätt ordning."),
                t("Följ arbetet medan det händer."),
                t("Se vad du har åstadkommit."),
              ][i]
            }}</span>
          </div>
        </div></template
      >
      <template v-else>
        <StatisticsView :navigation="statisticsNavigation" v-if="currentView === 'statistics'" :client="api" :credential="sessionToken" :repositories="statisticsRepositories" v-model:preferences="statisticsPreferences" :demo="isDemo" :session="generation" :rules="rules" />
        <OrchestrasView v-else-if="currentView === 'orchestras'" v-model:repository="orchestraRepository" :lanes="contentLanes" :rules="rules" :unchecked="laneFreshness.unchecked.value" :target="orchestraTarget" :owner-display="repositoryOwnerDisplay" :histories="orchestraHistories" :histories-loading="orchestraHistoryLoading" v-model:list="listMode"
          :row-props="rowProps" :card-props="cardProps" :fullscreen="boardFullscreen" @read="readIssue" @parent-select="revealParentIssue">
          <template #handle><FullscreenHandle v-if="boardFullscreen" :open="mobileSidebarOpen" @toggle="toggleFullscreenSidebar" /></template>
          <template #fullscreen><FullscreenToggle ref="orchestrasFullscreenButton" :on="boardFullscreen" @toggle="setBoardFullscreen(!boardFullscreen)" /></template>
        </OrchestrasView>
        <div v-show="currentView === 'overview'">
        <div class="board-chrome">
        <section v-show="!boardFullscreen" class="page-heading">
          <h1>
            {{ t("Projektöversikt") }}<span class="heading-dot">.</span>
          </h1>
        </section>
        <p v-if="publicMode" v-show="!boardFullscreen" class="notice">{{ t("Publik vy · Uppdateras manuellt") }}</p>
        <div v-if="isDemo" v-show="!boardFullscreen" class="notice demo-notice">
          <span>{{
            t(
              "Du utforskar en demo med fiktiva projekt. Anslut GitHub för att se dina egna.",
            )
          }}</span
          ><button class="text-button" @click="logout">
            {{ t("Anslut konto") }} <ArrowRight :size="14" />
          </button>
        </div>
        <OverviewSummary v-show="!boardFullscreen" :repositories="sidebarRepos" :query="query" :repository-queries="activeRepositoryQueries" :counts="stats" :lanes="contentLanes" :repository-lanes="lanes" :rules="rules" :unchecked="laneFreshness.unchecked.value" :hide-coordination="hideCoordination" :inactive-grace-ms="inactiveGraceMs" :inactivity-now="inactivityNow"
          :live="!showingCache && !restoring && !lanes.some(lane => lane.loading)" :session="generation" :logged-in="loggedIn || publicMode"
          @choose-repositories="picker = true" />
        <!-- data-busy (#151): non-visual "sync finished" signal for tests; per-repository and combined headers show status. -->
        <div class="board-toolbar" :data-busy="busy ? 'true' : 'false'">
          <Teleport defer to="#board-fullscreen-handle-slot" :disabled="!handleBesideSidebar"
          ><FullscreenHandle v-if="boardFullscreen && currentView === 'overview'" :open="mobileSidebarOpen" @toggle="toggleFullscreenSidebar" /></Teleport>
          <label id="issue-search" class="search"
            ><Search :size="17" /><input ref="issueSearch"
              v-model="query"
              :aria-label="t('Sök issues')"
              :placeholder="t('Sök issues, labels eller nummer…')" /></label
          ><ViewOptions :busy="combinedSyncing && !splitByRepository"
          ><BoardGroupingToggle v-model="boardGrouping" :list="listMode" />
          <button v-if="canGroupOrchestras" type="button" class="orchestra-grouping" :aria-pressed="groupOrchestras"
            :aria-label="t('Gruppera Pågående efter orkester')" :title="t('Gruppera Pågående efter orkester')" @click="groupOrchestras = !groupOrchestras"
            ><Music :size="16" aria-hidden="true" /><span class="orchestra-grouping-text">{{ t("Orkestrar") }}</span
            ><span class="board-options-text">{{ t("Gruppera Pågående efter orkester") }}</span></button>
          <template v-if="!splitByRepository && contentLanes.length">
          <span v-if="isDemo" class="lane-sync combined-sync">
            <span class="board-options-text">{{ t("Senast uppdaterad") }}</span>
            <time v-if="refreshed" :datetime="new Date(refreshed).toISOString()"
              :title="t('Senast uppdaterad {time}', { time: statusTime(refreshed) })">{{ statusTime(refreshed) }}</time>
          </span>
          <button v-else-if="combinedSyncing || refreshed" type="button" class="lane-sync combined-sync"
            :class="{ syncing: combinedSyncing }" :aria-disabled="combinedSyncing"
            :aria-label="combinedSyncing ? t('Hämtar issues för den gemensamma boarden…')
              : t('Senast uppdaterad {time} · Klicka för att uppdatera alla repositories nu', { time: statusTime(refreshed!) })"
            :data-tooltip="combinedSyncing ? t('Hämtar issues för den gemensamma boarden…')
              : t('Senast uppdaterad {time} · Klicka för att uppdatera nu', { time: statusTime(refreshed!) })"
            :title="combinedSyncing ? t('Hämtar issues för den gemensamma boarden…')
              : t('Senast uppdaterad {time} · Klicka för att uppdatera nu', { time: statusTime(refreshed!) })"
            @click="refreshFromStatus()"
            ><span class="board-options-text">{{ combinedSyncing ? t("Uppdaterar…") : t("Senast uppdaterad") }}</span
            ><span v-if="combinedSyncing" class="lane-sync-spinner" aria-hidden="true"
            /><time v-else :datetime="new Date(refreshed!).toISOString()">{{ statusTime(refreshed!) }}</time
            ><RefreshCw v-if="!combinedSyncing" class="board-options-text board-options-refresh" :size="16" aria-hidden="true" /></button>
          </template>
          <BoardModeToggle v-model:list="listMode" :label="t('Visningsläge för boarden')"
          /></ViewOptions><FullscreenToggle ref="fullscreenButton" :on="boardFullscreen" @toggle="setBoardFullscreen(!boardFullscreen)"
        /></div>
        <div v-if="projectErrors.length" role="status">
        <button type="button" class="notice error project-error-summary" aria-haspopup="dialog" @click="openEventHistory(true)">
          <CircleAlert :size="20" aria-hidden="true" /><span>{{ t(projectErrors.length === 1 ? 'Ett projektfel har inträffat' : '{count} projektfel har inträffat', { count: projectErrors.length }) }}</span><span>{{ t("Visa detaljer") }}</span>
        </button>
        </div>
        <div v-if="loggedIn && syncError && !lanes.some(lane => lane.error === syncError)" class="notice error sync-error" role="alert">
          {{ syncError }} {{ t("Tidigare data visas om de finns.") }}
        </div>
        <div v-if="busy && !lanes.length" class="empty-state">
          <RefreshCw class="spinning" :size="25" />
          <h2>{{ t("Hämtar ditt flöde") }}</h2>
          <p>{{ t("Issues, labels och starttider hämtas från GitHub.") }}</p>
        </div>
        <div v-else-if="!lanes.length" class="empty-state">
          <Layers3 :size="32" />
          <h2>{{ t("Ge dina projekt en plats") }}</h2>
          <p>
            {{ t("Välj vilka repositories du vill följa i din översikt.") }}
          </p>
          <button class="button primary" @click="picker = true">
            <Plus :size="16" /> {{ t("Välj repositories") }}
          </button>
        </div>
        <div v-else-if="!contentLanes.length" class="empty-state board-hidden-state">
          <EyeOff :size="32" aria-hidden="true" />
          <h2>{{ t("Alla repositories är dolda") }}</h2>
          <p>{{ t("Visa dem igen i vänstermenyn eller under Ordna repositories i Inställningar.") }}</p>
        </div>
        </div>
        <p class="sr-only" role="status" aria-live="polite">{{ layoutAnnouncement }}</p>
        <p class="sr-only" role="status" aria-live="polite">{{ mobileNavigationAnnouncement }}</p>
        <template v-if="splitByRepository">
        <RepositorySection
          v-for="(lane, laneIndex) in contentLanes"
          :key="lane.repo.id"
          :id="'repo-' + lane.repo.id"
          :collapsed="collapsedRepos.includes(lane.repo.full_name)"
        >
          <template #header>
            <RepositoryHeading :repository="lane.repo" :collapsed="collapsedRepos.includes(lane.repo.full_name)"
              :controls="'lane-content-' + lane.repo.id" :toggle-name="lane.repo.name" @toggle="toggleCollapsed(lane.repo.full_name)">
              <template #badges><span v-if="!lane.loading" class="private-badge workflow-badge" :title="t('Identifierat labelflöde för prioritering och status')">{{ workflow(lane.labels) }}</span><OrchestraCount :lane="lane" :rules="rules[lane.repo.full_name]" /></template>
            </RepositoryHeading>
            <RepositoryActivity :activities="observedRepositoryActivity(lane)" />
            <div class="lane-meta">
              <span v-if="isDemo" class="lane-sync">
                <time v-if="repoSyncedAt[lane.repo.full_name]" :datetime="new Date(repoSyncedAt[lane.repo.full_name]!).toISOString()"
                  :title="t('Senast uppdaterad {time}', { time: statusTime(repoSyncedAt[lane.repo.full_name]!) })"
                  >{{ statusTime(repoSyncedAt[lane.repo.full_name]!) }}</time>
              </span>
              <button v-else-if="syncingRepos.has(lane.repo.full_name) || repoSyncedAt[lane.repo.full_name]" type="button" class="lane-sync"
                :class="{ syncing: syncingRepos.has(lane.repo.full_name) }" :aria-disabled="syncingRepos.has(lane.repo.full_name)"
                :aria-label="syncingRepos.has(lane.repo.full_name) ? t('Hämtar issues för {name}…', { name: lane.repo.full_name })
                  : t('Senast uppdaterad {time} · Klicka för att uppdatera {name} nu', { time: statusTime(repoSyncedAt[lane.repo.full_name]!), name: lane.repo.full_name })"
                :data-tooltip="syncingRepos.has(lane.repo.full_name) ? t('Hämtar issues för {name}…', { name: lane.repo.full_name })
                  : t('Senast uppdaterad {time} · Klicka för att uppdatera nu', { time: statusTime(repoSyncedAt[lane.repo.full_name]!) })"
                :title="syncingRepos.has(lane.repo.full_name) ? t('Hämtar issues för {name}…', { name: lane.repo.full_name })
                  : t('Senast uppdaterad {time} · Klicka för att uppdatera nu', { time: statusTime(repoSyncedAt[lane.repo.full_name]!) })"
                @click="refreshFromStatus(lane.repo.full_name)"
                ><span v-if="syncingRepos.has(lane.repo.full_name)" class="lane-sync-spinner" aria-hidden="true"
                /><time v-else :datetime="new Date(repoSyncedAt[lane.repo.full_name]!).toISOString()">{{ statusTime(repoSyncedAt[lane.repo.full_name]!) }}</time></button>
              <span v-if="!lane.loading && (!lane.error || lane.issues.length)" class="repository-issue-count">{{ laneIssues(lane).length }} issues</span>
              <span v-else-if="lane.loading" class="repository-issue-count">{{ t("Hämtar…") }}</span>
              <RepositoryFilter v-model="repositoryQueries[lane.repo.full_name]" :repository="lane.repo.full_name" :id="'repository-filter-' + lane.repo.id" />
              <div class="lane-actions">
              <button
                v-if="!isDemo"
                class="icon-button"
                @click="editRules(lane)"
                :aria-label="t('Repositoryegenskaper för ') + lane.repo.name"
                :title="t('Repositoryegenskaper')"
              >
                <Settings2 :size="16" />
              </button>
              </div>
            </div>
              <span v-if="!lane.loading && (!lane.error || lane.issues.length)" class="lane-summary" :aria-label="t('Sammanfattning för {name}', { name: lane.repo.name })">
                <span>{{ t('Backlog: {count}', { count: sidebarRepoByName.get(lane.repo.full_name)?.backlog || 0 }) }}</span>
                <span>{{ t('Pågående: {count}', { count: sidebarRepoByName.get(lane.repo.full_name)?.progress || 0 }) }}</span>
                <span>{{ t('Stängda senaste 30 dagarna: {count}', { count: sidebarRepoByName.get(lane.repo.full_name)?.closed || 0 }) }}</span>
              </span>
          </template>
          <div v-show="!collapsedRepos.includes(lane.repo.full_name)" :id="'lane-content-' + lane.repo.id">
          <p v-if="!lane.loading && !lane.error && (query || repositoryQueries[lane.repo.full_name]) && !laneIssues(lane).length" class="repository-filter-empty" role="status">
            {{ t("Inga issues i {name} matchar filtren.", { name: lane.repo.full_name }) }}
          </p>
          <div v-if="lane.timerWarning" class="notice">
            {{
              t(
                "Vissa starttider kunde inte hämtas. Tidräknaren visas när historiken är tillgänglig.",
              )
            }}
          </div>
          <div v-if="lane.loading" class="repository-loading" role="status" aria-live="polite">
            <RefreshCw class="spinning" :size="21" aria-hidden="true" />
            {{ t("Hämtar issues för {name}…", { name: lane.repo.full_name }) }}
          </div>
          <div v-else-if="laneIndex < renderedLanes && (!lane.error || lane.issues.length)" class="swimlane" :class="{ 'list-mode': listMode }">
            <BoardColumn
              v-for="col in columns"
              :key="col.key"
              :id="'board-' + lane.repo.id + '-' + col.key"
              :aria-label="t('{status} i {repository}', { status: mobileStatusLabel(col.key), repository: lane.repo.full_name })"
              :column="col"
              :lane="lane"
              :items="items(lane, col.key)"
              :list-mode="listMode"
              :group-orchestras="groupOrchestras" :limit="shownLimit(lane.repo.full_name, col.key)"
              :limit-increment="initialLimit(lane.repo.full_name)" :base-limit="initialLimit(lane.repo.full_name)"
              :estimate-groups="laneEstimateGroups.get(lane.repo.full_name) ?? []"
              :sort="columnSorts[col.key]"
              :filtered="Boolean(query || repositoryQueries[lane.repo.full_name])"
              :card-props="cardProps"
              :row-props="rowProps"
              @update:sort="setColumnSort(col.key, $event)"
              @show-more="visibleLimit[lane.repo.full_name + col.key] = shownLimit(lane.repo.full_name, col.key) + initialLimit(lane.repo.full_name)"
              @collapse="delete visibleLimit[lane.repo.full_name + col.key]"
              @read="readIssue"
              @parent-select="revealParentIssue"
              @child-select="revealParentIssue"
            />
          </div>
          </div>
        </RepositorySection>
        </template>
        <section v-else-if="swimlanes && contentLanes.length" class="swimlane-board" :class="{ 'list-mode': listMode }" :aria-label="t('Simbanor per repository')">
          <div v-if="listMode" class="swimlane-table-viewport" tabindex="0" :aria-label="t('Simbanor per repository')" :style="{ '--project-count': contentLanes.length }">
            <table class="swimlane-table">
              <caption class="sr-only">{{ t('Simbanor per repository') }}</caption>
              <thead><tr>
                <th v-for="lane in contentLanes" :id="'repo-' + lane.repo.id" :key="lane.repo.id" scope="col" class="swimlane-table-project" tabindex="-1" :data-repository="lane.repo.full_name" :style="{ '--repository-color': workspaceRepositoryColors[lane.repo.full_name] }">
                  <RepositoryHeading :repository="lane.repo" :collapsible="false" :controls="'swimlane-content-' + lane.repo.id" :heading-id="'swimlane-title-' + lane.repo.id"
                    :label="sidebarRepositoryDisplayName(lane.repo.full_name, orderedLanes.map(item => item.repo.full_name), repositoryOwnerDisplay)">
                    <template v-if="laneHasOrchestras(lane)" #badges><OrchestraCount :lane="lane" :rules="rules[lane.repo.full_name]" compact /></template>
                  </RepositoryHeading>
                </th>
              </tr></thead>
              <tbody v-for="col in columns" :key="col.key" :data-status="col.key">
                <tr class="swimlane-table-status"><th :id="'swimlane-status-' + col.key" :colspan="contentLanes.length" scope="rowgroup">
                  <BoardColumn header-only floating-sort :column="col" :items="combinedColumns[col.key]!" :estimate-groups="combinedEstimateGroups"
                    :sort="columnSorts[col.key]" :loading="contentLanes.some(lane => lane.loading || lane.error)" :card-props="cardProps" :row-props="rowProps"
                    @update:sort="setColumnSort(col.key, $event)" />
                  <!-- #441/#503: per-repository "Showing X of Y" labels sit in the status row above their own column, so every cell's rows start level; the sr-only cell label carries the accessible text. -->
                  <div class="swimlane-status-counts" aria-hidden="true">
                    <span v-for="(lane, laneIndex) in contentLanes" :key="lane.repo.id" class="swimlane-status-count-slot">
                      <span v-if="hiddenCellCount(lane, laneIndex, col.key) !== null" class="swimlane-cell-count" :data-repository="lane.repo.full_name">{{ t('Visar {shown} av {total}', { shown: shownLimit(lane.repo.full_name, col.key), total: hiddenCellCount(lane, laneIndex, col.key)! }) }}</span>
                    </span>
                  </div>
                </th></tr>
                <tr class="swimlane-table-status-cells">
                  <td v-for="(lane, laneIndex) in contentLanes" :key="lane.repo.id" :headers="'repo-' + lane.repo.id + ' swimlane-status-' + col.key" :data-repository="lane.repo.full_name" class="swimlane-table-cell">
                    <div v-if="lane.loading" class="repository-loading" role="status">{{ t('Hämtar issues för {name}…', { name: lane.repo.full_name }) }}</div>
                    <template v-else-if="laneIndex < renderedLanes && (!lane.error || lane.issues.length)">
                      <span v-if="hiddenCellCount(lane, laneIndex, col.key) !== null" class="swimlane-cell-count-label sr-only">{{ t('{status}: visar {shown} av {total}', { status: col.title, shown: shownLimit(lane.repo.full_name, col.key), total: items(lane, col.key).length }) }}</span>
                      <!-- #555: a phone shows one repository at a time, so its label sits in its own column instead of the shared status row. -->
                      <span v-if="hiddenCellCount(lane, laneIndex, col.key) !== null" class="swimlane-phone-count" aria-hidden="true">{{ t('Visar {shown} av {total}', { shown: shownLimit(lane.repo.full_name, col.key), total: hiddenCellCount(lane, laneIndex, col.key)! }) }}</span>
                      <BoardColumn cell list-mode :id="'board-' + lane.repo.id + '-' + col.key"
                        :aria-label="t('{status} i {repository}', { status: mobileStatusLabel(col.key), repository: lane.repo.full_name })"
                        :column="col" :lane="lane" :items="items(lane, col.key)" :group-orchestras="groupOrchestras" :limit="shownLimit(lane.repo.full_name, col.key)" :limit-increment="initialLimit(lane.repo.full_name)" :base-limit="initialLimit(lane.repo.full_name)"
                        :estimate-groups="laneEstimateGroups.get(lane.repo.full_name) ?? []" :sort="columnSorts[col.key]" :filtered="Boolean(query)" :card-props="cardProps" :row-props="rowProps"
                        @show-more="visibleLimit[lane.repo.full_name + col.key] = shownLimit(lane.repo.full_name, col.key) + initialLimit(lane.repo.full_name)"
                        @collapse="delete visibleLimit[lane.repo.full_name + col.key]"
                        @read="readIssue" @parent-select="revealParentIssue" @child-select="revealParentIssue" />
                    </template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <template v-else>
          <!-- #390: Cards share one status header row; lanes are horizontal bands below it. In List each lane is a vertical column. -->
          <div v-if="!listMode" class="swimlane-board-head">
            <BoardColumn
              v-for="col in columns"
              :key="col.key"
              header-only
              :aria-label="t('{status} i alla repositories', { status: mobileStatusLabel(col.key) })"
              :column="col"
              :items="combinedColumns[col.key]!"
              :estimate-groups="combinedEstimateGroups"
              :sort="columnSorts[col.key]"
              :loading="contentLanes.some(lane => lane.loading || lane.error)"
              :card-props="cardProps"
              :row-props="rowProps"
              @update:sort="setColumnSort(col.key, $event)"
            />
          </div>
          <section
            v-for="(lane, laneIndex) in contentLanes"
            :key="lane.repo.id"
            :id="'repo-' + lane.repo.id"
            class="swimlane-band"
            :class="{ 'is-collapsed': collapsedRepos.includes(lane.repo.full_name) }"
            :style="{ '--repository-color': workspaceRepositoryColors[lane.repo.full_name] }"
            :data-repository="lane.repo.full_name"
            :aria-labelledby="'swimlane-title-' + lane.repo.id"
          >
            <header class="swimlane-band-header">
              <RepositoryHeading :repository="lane.repo" :collapsed="collapsedRepos.includes(lane.repo.full_name)" :heading-id="'swimlane-title-' + lane.repo.id"
                :controls="'swimlane-content-' + lane.repo.id" :toggle-name="lane.repo.name" @toggle="toggleCollapsed(lane.repo.full_name)">
                <template v-if="laneHasOrchestras(lane)" #badges><OrchestraCount :lane="lane" :rules="rules[lane.repo.full_name]" /></template>
              </RepositoryHeading>
              <span v-if="!lane.loading && (!lane.error || lane.issues.length)" class="swimlane-counts">
                <span v-for="col in columns" :key="col.key" class="swimlane-count" :class="col.key"
                  ><i aria-hidden="true" />{{ t("{status}: {count}", { status: col.title, count: items(lane, col.key).length }) }}</span>
              </span>
              <span v-else-if="lane.loading" class="swimlane-counts">{{ t("Hämtar…") }}</span>
            </header>
            <div v-show="!collapsedRepos.includes(lane.repo.full_name)" :id="'swimlane-content-' + lane.repo.id" class="swimlane-band-content">
              <div v-if="lane.timerWarning" class="notice">{{ t("Vissa starttider kunde inte hämtas. Tidräknaren visas när historiken är tillgänglig.") }}</div>
              <div v-if="lane.loading" class="repository-loading" role="status" aria-live="polite">
                <RefreshCw class="spinning" :size="20" aria-hidden="true" />{{ t("Hämtar issues för {name}…", { name: lane.repo.full_name }) }}
              </div>
              <div v-else-if="laneIndex < renderedLanes && (!lane.error || lane.issues.length)" class="swimlane" :class="{ 'list-mode': listMode }">
                <BoardColumn
                  v-for="col in columns"
                  :key="col.key"
                  cell
                  :id="'board-' + lane.repo.id + '-' + col.key"
                  :aria-label="t('{status} i {repository}', { status: mobileStatusLabel(col.key), repository: lane.repo.full_name })"
                  :column="col"
                  :lane="lane"
                  :items="items(lane, col.key)"
                  :list-mode="listMode"
                  :group-orchestras="groupOrchestras" :limit="shownLimit(lane.repo.full_name, col.key)"
                  :limit-increment="initialLimit(lane.repo.full_name)" :base-limit="initialLimit(lane.repo.full_name)"
                  :estimate-groups="laneEstimateGroups.get(lane.repo.full_name) ?? []"
                  :sort="columnSorts[col.key]"
                  :filtered="Boolean(query)"
                  :card-props="cardProps"
                  :row-props="rowProps"
                  @update:sort="setColumnSort(col.key, $event)"
                  @show-more="visibleLimit[lane.repo.full_name + col.key] = shownLimit(lane.repo.full_name, col.key) + initialLimit(lane.repo.full_name)"
              @collapse="delete visibleLimit[lane.repo.full_name + col.key]"
                  @read="readIssue"
                  @parent-select="revealParentIssue"
                  @child-select="revealParentIssue"
                />
              </div>
            </div>
          </section>
          </template>
        </section>
        <section v-else-if="contentLanes.length" class="combined-board" :aria-label="t('Gemensam board')">
          <template v-for="lane in contentLanes" :key="lane.repo.full_name">
            <p v-if="lane.loading" class="repository-loading" role="status"><RefreshCw class="spinning" :size="20" aria-hidden="true" />{{ t("Hämtar issues för {name}…", { name: lane.repo.full_name }) }}</p>
            <p v-if="lane.timerWarning" class="notice"><strong>{{ lane.repo.full_name }}</strong> {{ t("Vissa starttider kunde inte hämtas. Tidräknaren visas när historiken är tillgänglig.") }}</p>
          </template>
          <div class="swimlane" :class="{ 'list-mode': listMode }">
            <BoardColumn
              v-for="col in columns"
              :key="col.key"
              :id="'board-combined-' + col.key"
              :aria-label="t('{status} i alla repositories', { status: mobileStatusLabel(col.key) })"
              :column="col"
              :items="combinedColumns[col.key]!"
              :selected-repository="selectedCombinedRepository"
              :show-repository="true"
              :list-mode="listMode"
              :group-orchestras="groupOrchestras" :limit="combinedLimit(col.key)"
              :limit-increment="columnLimit"
              :base-limit="columnLimit"
              :estimate-groups="combinedEstimateGroups"
              :sort="columnSorts[col.key]"
              :loading="contentLanes.some(lane => lane.loading || lane.error)"
              :filtered="Boolean(query)"
              :card-props="cardProps"
              :row-props="rowProps"
              @update:sort="setColumnSort(col.key, $event)"
              @show-more="combinedLimits[col.key] = combinedLimit(col.key) + columnLimit"
              @collapse="resetCombinedLimit(col.key)"
              @read="readIssue"
              @parent-select="revealParentIssue"
              @child-select="revealParentIssue"
            />
          </div>
        </section>
        <footer class="board-footer">
          <span
            ><Github :size="14" />
            {{ t("Dina repositories. Ditt arbetssätt.") }}</span
          ><span>{{
            isDemo
              ? t("Fiktiva exempeldata")
              : t("Läsande vy · ändra issues på GitHub")
          }}</span>
        </footer></div></template
      >
    </main>
  </div>
  <div v-if="picker" class="modal-backdrop" @click.self="picker = false">
    <section
      ref="pickerDialog"
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="picker-title"
    >
      <div class="modal-heading">
        <div>
          <span class="eyebrow">{{ t("DIN ÖVERSIKT") }}</span>
          <h2 id="picker-title">{{ t("Välj repositories") }}</h2>
        </div>
        <button
          class="icon-button"
          @click="picker = false"
          :aria-label="t('Stäng')"
          :title="t('Stäng')"
        >
          <X :size="20" />
        </button>
      </div>
      <p>
        {{ t("En swimlane per projekt. Ditt val sparas på den här enheten.") }}
      </p>
      <form v-if="publicMode" class="token-form" @submit.prevent="addPublicRepository">
        <label for="public-repository">{{ t("Publikt repository") }}</label>
        <input id="public-repository" v-model="publicRepoInput" :placeholder="t('ägare/repo eller https://github.com/ägare/repo')" required autocomplete="off" spellcheck="false" :disabled="publicRepoBusy" />
        <button class="button" :disabled="publicRepoBusy || !publicRepoInput.trim()">{{ publicRepoBusy ? t("Hämtar repository…") : t("Lägg till repository") }}</button>
        <p v-if="publicRepoError" class="error" role="alert">{{ publicRepoError }}</p>
      </form>
      <label class="search"
        ><Search :size="17" /><input
          v-model="repoQuery"
          autofocus
          :placeholder="t('Sök repositories…')"
          :aria-label="t('Sök repositories')"
      /></label>
      <div class="repo-options">
        <label v-for="repo in filteredRepos" :key="repo.id" v-picker-row class="repo-option" :data-picker-repository="repo.full_name"
          ><input
            type="checkbox"
            :checked="pendingSelected.includes(repo.full_name)"
            @change="toggleRepo(repo.full_name)"
          /><ProjectIcon :repository="repo.full_name" :size="20" /><span class="repo-option-text"
            ><strong>{{ repo.full_name }}</strong
            ><small>{{
              repo.description || t("Ingen beskrivning")
            }}</small></span
          ><span v-if="repo.private" class="private-badge">{{
            t("Privat")
          }}</span></label
        >
        <p v-if="!filteredRepos.length && !filteredExternalRepos.length">
          {{ t("Inga repositories matchar sökningen.") }}
        </p>
        <template v-if="filteredExternalRepos.length">
          <h3 class="repo-options-group">{{ t("Andras publika projekt") }}</h3>
          <div v-for="repo in filteredExternalRepos" :key="repo.id" v-picker-row class="repo-option external-repo-option" :data-picker-repository="repo.full_name">
            <label class="external-repo-choice"
              ><input
                type="checkbox"
                :checked="pendingSelected.includes(repo.full_name)"
                @change="toggleRepo(repo.full_name)"
              /><ProjectIcon :repository="repo.full_name" :size="20" /><span class="repo-option-text"
                ><strong>{{ repo.full_name }}</strong
                ><small>{{ repo.description || t("Ingen beskrivning") }}</small></span
              ></label>
            <button type="button" class="icon-button" :aria-label="t('Ta bort {name}', { name: repo.name })" :title="t('Ta bort {name}', { name: repo.name })" @click="removeExternalRepository(repo.full_name)"><X :size="16" /></button>
          </div>
        </template>
      </div>
      <ExternalRepositoryForm v-if="loggedIn && !publicMode" :add="addExternalRepository" />
      <div class="modal-footer">
        <span>{{ pendingSelected.length }}{{ t(" valda") }}</span
        ><button class="button primary" @click="applyRepos">
          {{ t("Visa översikt") }} <ArrowRight :size="16" />
        </button>
      </div>
    </section>
  </div>
  <div v-if="editing" class="modal-backdrop" @click.self="applyRules">
    <form
      ref="rulesDialog"
      class="modal repository-properties"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-title"
      @submit.prevent="applyRules"
    >
      <div class="modal-heading">
        <h2 id="rules-title">{{ t("Repositoryegenskaper") }}</h2>
        <button
          type="button"
          class="icon-button"
          @click="applyRules"
          :aria-label="t('Stäng')"
          :title="t('Stäng')"
        >
          <X :size="20" />
        </button>
      </div>
      <p>{{ editing }} · {{ t("Gäller bara din vy") }}</p>
      <button type="button" class="notification-toggle" role="switch"
        :aria-checked="notificationsEnabled(editing)" :aria-label="t('Notiser för ') + editing.split('/').pop()"
        :disabled="notificationPending !== null" :class="{ enabled: notificationsEnabled(editing) }"
        @click="toggleNotifications(editing)">
        <Bell v-if="notificationsEnabled(editing)" :size="16" /><BellOff v-else :size="16" />
        {{ t("Notiser") }} {{ notificationsEnabled(editing) ? t("på") : t("av") }}
      </button>
      <div v-if="notificationNotice" class="notice notification-notice" role="status">
        <span>{{ notificationNotice }}</span><button type="button" class="icon-button"
          :aria-label="t('Stäng notismeddelande')"
          :title="t('Stäng notismeddelande')" @click="notificationNotice = ''"><X :size="16" /></button>
      </div>
      <h3>{{ t("Labelregler") }}</h3>
      <p>{{ t("Lämna tomt för automatisk detektering. Ange exakta labelnamn.") }}</p>
      <label
        v-for="field in [
          ['progress', t('Pågående arbete')],
          ['high', t('Hög prioritet')],
          ['medium', t('Medium prioritet')],
          ['low', t('Låg prioritet')],
        ] as const"
        :key="field[0]"
        class="rule-field"
        >{{ t(field[1])
        }}<input
          v-model="rules[editing]![field[0]]"
          :placeholder="t('Automatiskt')"
      /></label>
      <ColumnLimitField id="repository-column-limit" :model-value="repositoryColumnLimits[editing] ?? null"
        :inherit="columnLimit" @update:model-value="setRepositoryColumnLimit(editing!, $event)" />
      <div class="modal-footer">
        <span>{{ t("Gäller bara din vy") }}</span
        ><button class="button primary">{{ t("Spara och hämta igen") }}</button>
      </div>
    </form>
  </div>
  <VersionUpdate :open="updateAvailable && !updateDeferred" :seconds="updateSeconds" :counting="updateCounting"
    :applying="updateApplying" :error="updateError" :summary="updateSummary" :available-version="availableBuild"
    @install="appUpdate.reloadNow()" @defer="deferUpdate" @read-more="openReleaseNotes(newNoteDays)" />
  <EventHistory :open="eventHistoryOpen" :events="eventHistory.entries" :errors="projectErrors" :show-errors="eventHistoryErrors"
    @close="eventHistoryOpen = false" @open-issue="openEventIssue" @seen="markEventsSeen" @retry="refreshFromStatus($event)" />
  <UpdateDialog :open="updateDialogOpen" :available="updateAvailable" :applying="updateApplying" :error="updateError"
    :deferred="updateDeferred" :summary="updateSummary" :available-version="availableBuild"
    @close="updateDialogOpen = false" @install="appUpdate.reloadNow()" @read-more="openReleaseNotes(newNoteDays)" />
  <ReleaseNotes :open="releaseNotesOpen" :days="releaseNotesDays" @close="releaseNotesOpen = false" />
  <LogoutDialog
    :open="logoutPrompt"
    :busy="logoutBusy"
    @cancel="logoutPrompt = false"
    @confirm="confirmLogout"
  />
  <MobileHandoff
    v-if="handoffOpen && sessionToken"
    :token="sessionToken"
    :selected="selected"
    :rules="rules"
    :preferences="transferablePreferences"
    @close="handoffOpen = false"
    @scan="scannerOpen = true"
  />
  <ScanLogin v-if="scannerOpen" :mode="loggedIn ? 'preferences' : 'login'" @close="scannerOpen = false"
    @scanned="payload => void importScanned(payload)" />
  <AccountSwitchDialog :open="Boolean(accountSwitch)" :current="accountSwitch?.current ?? null"
    :incoming="accountSwitch?.incoming ?? ''" @cancel="answerAccountSwitch(false)" @confirm="answerAccountSwitch(true)" />
</template>

<style scoped>
/* The version section takes the free space so it sits directly above the footer. */
.sidebar-footer { margin-top: 0; }
.startup-placeholder { display: grid; gap: 20px; padding: 32px 0; max-width: 480px; opacity: .5; }
/* Counts sit before search; the action button keeps the same right edge for every count. */
.repository-issue-count { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
@media (max-width: 950px) {
  .repository-issue-count { display: none; }
}
.repository-filter-empty { margin: 0; padding: 0 18px 14px; color: var(--muted); font-size: 13px; }

.repository-loading { display: flex; align-items: center; gap: 10px; padding: 30px 18px; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.repository-loading svg { flex-shrink: 0; }
.combined-board { margin-bottom: 25px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); overflow: hidden; }
.repository-properties { overflow-wrap: anywhere; }
.repository-properties .modal-heading h2 { min-width: 0; }
.repository-properties .modal-heading > button { flex-shrink: 0; }
.repository-properties .modal-footer { flex-wrap: wrap; }
.repository-properties .modal-footer > button { margin-left: auto; }
.repo-options-group { margin: var(--space-4) 0 0; font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
.external-repo-option { cursor: default; padding-block: var(--space-2); }
.external-repo-choice { display: flex; align-items: center; gap: var(--space-3); flex: 1; min-width: 0; padding-block: var(--space-2); cursor: pointer; }
.external-repo-choice > input { width: 16px; height: 16px; flex-shrink: 0; }
.external-repo-choice > .repo-option-text { min-width: 0; flex: 1; }
@media (pointer: coarse) { .external-repo-option .icon-button { min-width: 44px; min-height: 44px; } }
.repository-navigation-highlight:not(.repository-selected) {
  outline: 2px solid var(--green);
  outline-offset: -2px;
  animation: repository-navigation-pulse 1.2s ease-out;
}
@keyframes repository-navigation-pulse {
  0%, 55% { outline-color: var(--green); }
  30%, 100% { outline-color: transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .repository-navigation-highlight:not(.repository-selected) { animation: none; }
}
</style>
