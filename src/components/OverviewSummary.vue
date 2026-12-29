<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from "vue";
import { Activity, CircleCheck, Layers3, LayoutDashboard, Music, Plus } from "@lucide/vue";
import RepositoryActivity from "./RepositoryActivity.vue";
import { repositoryActivity } from "../lib/repository-activity";
import { isWorking, listOrchestras, usesOrchestras } from "../lib/orchestras";
import OverviewEstimate from "./OverviewEstimate.vue";
import { overviewClosedSummary, overviewEstimateGroups, overviewRepositoryInfo } from "../lib/overview-estimates";
import { useLanguage } from "../lib/i18n";
import { estimateLabel } from "../lib/estimates";
import { untilNext, useNow } from "../composables/useNow";
import type { SidebarRepository } from "../lib/sidebar";
import type { Lane, Rules } from "../lib/model";
import { coalesceDeltas, VALUE_DELTA_MS, ValueDeltaTracker } from "../lib/value-delta";
import { emptyCounts, OVERVIEW_DELTA_MS, OverviewFeedbackTracker, overviewKeys, signedDelta, summarizeOverviewSecondary, type OverviewCounts, type OverviewOutcome } from "../lib/overview-feedback";
import { boardNow } from "../lib/clock";
const props = defineProps<{
  query?: string; repositoryQueries?: Record<string, string>;
  repositories: SidebarRepository[];
  counts: OverviewCounts; lanes: Lane[];
  /** All selected repositories' lanes for the Repositories card; `lanes` holds only those shown on the board (#371). */
  repositoryLanes?: Lane[]; rules: Record<string, Rules>; hideCoordination: boolean;
  /** Repositories whose data awaits a check (#553). */
  unchecked?: ReadonlySet<string>;
  live: boolean; session: number | string; loggedIn: boolean;
  /** Inactivity rule (#430): grace in ms and the clock that moves repositories to inactive. */
  inactiveGraceMs?: number; inactivityNow?: number;
}>();
const emit = defineEmits<{ chooseRepositories: [] }>();
const { t } = useLanguage();
// Closed-window counts move with whole minutes; new data recomputes them with the current time.
const clock = useNow(at => untilNext(at, 60000), { board: true });
const current = () => Math.max(clock.value, boardNow());
const tracker = new OverviewFeedbackTracker();
const deltas = reactive(emptyCounts());
const outcomes = reactive<Record<keyof OverviewCounts, OverviewOutcome>>({ open: null, progress: null, closed: null });
const timers = new Map<keyof OverviewCounts, ReturnType<typeof setTimeout>>();
let previousDisplay: OverviewCounts | null = null;
// Sub-value deltas (#188): baseline resets on board/filter/session changes, clock drift is rebaselined silently.
type SecondaryKey = keyof ReturnType<typeof summarizeOverviewSecondary>;
const secondaryKeys: SecondaryKey[] = ["activeRepositories", "backlogRepositories", "backlogIssues", "highPriorityOpen", "progressRepositories", "highPriorityProgress", "closedToday", "closedLast7Days"];
const secondaryTracker = new ValueDeltaTracker<SecondaryKey>();
const cellDeltas = reactive<Partial<Record<SecondaryKey, number>>>({});
const cellTimers = new Map<SecondaryKey, ReturnType<typeof setTimeout>>();
function clearCell(key: SecondaryKey) { clearTimeout(cellTimers.get(key)); cellTimers.delete(key); delete cellDeltas[key]; }
function trackSecondary() {
  const values = summarizeOverviewSecondary(props.lanes, props.rules, current(), props.hideCoordination, { query: props.query, repositoryQueries: props.repositoryQueries }, props.repositories, props.inactiveGraceMs);
  const scope = JSON.stringify([props.session, props.hideCoordination, props.query || "", props.repositoryQueries || {}, props.lanes.map(lane => lane.repo.full_name).sort(), props.rules]);
  const changes = secondaryTracker.update(values, scope, props.live);
  if (!props.live) for (const key of secondaryKeys) clearCell(key);
  const merged = coalesceDeltas({}, changes);
  for (const key of secondaryKeys) {
    const incoming = merged[key];
    if (!incoming) continue;
    clearTimeout(cellTimers.get(key));
    const sum = (cellDeltas[key] || 0) + incoming;
    if (sum) cellDeltas[key] = sum; else delete cellDeltas[key];
    cellTimers.set(key, setTimeout(() => clearCell(key), VALUE_DELTA_MS));
  }
}
function clear(key: keyof OverviewCounts) {
  clearTimeout(timers.get(key)); timers.delete(key); deltas[key] = 0; outcomes[key] = null;
}
// Depth 3 reaches rule fields edited in place; lanes are replaced, so their issues need no traversal (#121).
watch(() => [props.counts, props.lanes, props.rules, props.hideCoordination, props.live, props.session, props.query, props.repositoryQueries, props.repositories], () => {
  const changes = tracker.update(props.lanes, props.rules, props.hideCoordination, props.live, props.session, { query: props.query, repositoryQueries: props.repositoryQueries });
  for (const key of overviewKeys) {
    const visibleChange = previousDisplay ? props.counts[key] - previousDisplay[key] : 0;
    if (changes[key] && visibleChange) {
      clearTimeout(timers.get(key));
      // A filtered card may expose only part of the underlying change.
      const amount = Math.sign(changes[key]) === Math.sign(visibleChange)
        ? Math.sign(visibleChange) * Math.min(Math.abs(changes[key]), Math.abs(visibleChange)) : 0;
      deltas[key] += amount;
      if (!deltas[key]) outcomes[key] = null;
      else if (key === "progress") {
        const outcome = tracker.progressOutcome || (amount > 0 ? "positive" : null);
        // Keep setbacks visible if a burst also contains completed work.
        outcomes[key] = outcomes[key] === "negative" || outcome === "negative" ? "negative" : outcome || outcomes[key];
      } else outcomes[key] = deltas[key] > 0 ? "positive" : "negative";
      timers.set(key, setTimeout(() => clear(key), OVERVIEW_DELTA_MS));
    } else if (visibleChange || !props.live) clear(key);
  }
  previousDisplay = { ...props.counts };
  trackSecondary();
}, { immediate: true, deep: 3 });
watch([clock, () => props.inactivityNow], () => secondaryTracker.rebaseline(summarizeOverviewSecondary(props.lanes, props.rules, current(), props.hideCoordination, { query: props.query, repositoryQueries: props.repositoryQueries }, props.repositories, props.inactiveGraceMs)));
onBeforeUnmount(() => { for (const key of overviewKeys) clear(key); for (const key of secondaryKeys) clearCell(key); });
const estimateGroups = computed(() => overviewEstimateGroups(props.lanes, props.rules, props.hideCoordination, { query: props.query, repositoryQueries: props.repositoryQueries }));
const repositoryLanes = computed(() => props.repositoryLanes ?? props.lanes);
const totalRepositories = computed(() => new Set(repositoryLanes.value.map(lane => lane.repo.full_name)).size);
const activities = computed(() => repositoryLanes.value.flatMap(lane => {
  const activity = repositoryActivity(lane, props.rules[lane.repo.full_name] || {}, current());
  return activity ? [activity] : [];
}));
/** The Orchestras card (#546): only when a selected repository works with orchestras, then also at zero. */
const orchestras = computed(() => {
  if (!repositoryLanes.value.some(usesOrchestras)) return null;
  const all = listOrchestras(props.lanes, props.rules, current(), props.unchecked), active = all.filter(item => isWorking(item.state));
  const count = (state: string) => all.filter(item => item.state === state).length;
  return {
    names: active.map(item => item.name), stalled: count("stalled"), waiting: count("waiting"), idle: count("idle"),
    issues: new Set(active.flatMap(item => item.entries.filter(entry => isWorking(entry.state)).map(entry => entry.issue.html_url))).size,
  };
});
const orchestraTitle = computed(() => orchestras.value ? [
  t("Orkestrar med minst ett issue i arbete. Fritextfilter påverkar inte antalet."),
  ...(orchestras.value.names.length ? [orchestras.value.names.join(", ")] : []),
].join("\n") : "");
const repositoryInfo = computed(() => overviewRepositoryInfo(repositoryLanes.value));
const repositoryInfoLabel = computed(() => [
  t("Privata: {count}", { count: repositoryInfo.value.private }), t("Publika: {count}", { count: repositoryInfo.value.public }),
  ...(repositoryInfo.value.owners > 1 ? [t("Ägare: {count}", { count: repositoryInfo.value.owners })] : []),
]);
const repositoryInfoTitle = computed(() => t("Valda repositories fördelade på privata och publika{owners}. Fritextfilter påverkar inte fördelningen.", { owners: repositoryInfo.value.owners > 1 ? t(" samt antal olika ägare") : "" }));
const closedSummary = computed(() => overviewClosedSummary(estimateGroups.value, current()));
const closedMedian = computed(() => closedSummary.value.medianMs === null ? "" : t("median {time}", { time: estimateLabel(closedSummary.value.medianMs) }));
const closedTitle = computed(() => [
  closedSummary.value.source === "label" ? t("Story points från labels: {points}", { points: closedSummary.value.points })
    : t("Uppskattade story points: cirka {points}", { points: closedSummary.value.points }),
  t("Poängen omfattar samma filtrerade stängda issues som antalet."),
  ...(closedMedian.value ? [t("Mediantid i arbete för {count} stängda issues med känd starttid: {time}", { count: closedSummary.value.measured, time: estimateLabel(closedSummary.value.medianMs!) })] : []),
].map(part => part.replace(/[.]$/, "")).join(". ") + ".");
const secondary = computed(() => summarizeOverviewSecondary(props.lanes, props.rules, current(), props.hideCoordination, { query: props.query, repositoryQueries: props.repositoryQueries }, props.repositories, props.inactiveGraceMs));
const activeDefinition = computed(() => t("Aktiva projekt har minst ett issue i Backlog eller Pågående, eller håller på att laddas. Färdigladdade projekt med enbart stängda issues är inaktiva. Samma indelning används i sidomenyn. Anpassade arbetslabels och koordinationsfiltret respekteras. Fritextfilter påverkar inte antalet."));
const todayDefinition = computed(() => t("Inlästa issues i valda repositories som nu är stängda och har senaste stängning idag, i din lokala tidszon. Fritextfilter påverkar inte dagsuppgiften. Detta är inte en komplett historik över stängningar."));
interface SummaryCell { key: SecondaryKey; text: string; className?: string; title?: string }
const cards = computed(() => [
  {
    key: "open" as const, label: t("Öppna issues"), hint: t("att ta vidare"), icon: LayoutDashboard, style: "backlog",
    cells: [
      { key: "backlogIssues", text: t("{count} backlog", { count: secondary.value.backlogIssues }) },
      { key: "highPriorityOpen", text: t("{count} hög prio", { count: secondary.value.highPriorityOpen }) },
    ] as SummaryCell[],
  },
  {
    key: "progress" as const, label: t("Pågående"), hint: t("just nu"), icon: Activity, style: "progress",
    cells: [
      { key: "progressRepositories", text: t("{count} repos", { count: secondary.value.progressRepositories }) },
      { key: "highPriorityProgress", text: t("{count} hög prio", { count: secondary.value.highPriorityProgress }) },
    ] as SummaryCell[],
  },
  {
    key: "closed" as const, label: t("Stängda"), hint: t("senaste 30 dagarna"), icon: CircleCheck, style: "closed",
    cells: [
      { key: "closedToday", text: t("+{count} idag", { count: secondary.value.closedToday }), className: "stat-today", title: todayDefinition.value },
      { key: "closedLast7Days", text: t("{count} senaste 7 d", { count: secondary.value.closedLast7Days }) },
    ] as SummaryCell[],
  },
]);
const repositoryCells = computed(() => [
  { key: "activeRepositories" as const, text: t("{count} aktiva", { count: secondary.value.activeRepositories }) },
  { key: "backlogRepositories" as const, text: t("{count} backlog", { count: secondary.value.backlogRepositories }) },
]);
const announcement = computed(() => [
  ...cards.value.filter(card => deltas[card.key]).map(card => `${card.label}: ${signedDelta(deltas[card.key])}`),
  ...[...repositoryCells.value, ...cards.value.flatMap(card => card.cells)].filter(cell => cellDeltas[cell.key]).map(cell => `${cell.text}: ${signedDelta(cellDeltas[cell.key]!)}`),
].join(". "));
</script>
<template>
  <section class="stats" :class="{ 'has-orchestras': orchestras }" :aria-label="t('Sammanfattning')">
    <div class="stat repository-stat" data-stat="repositories">
      <span class="stat-icon repos"><Layers3 :size="20" aria-hidden="true" /></span>
      <div class="stat-content">
        <!-- Deliberate section label commonly used in Swedish technical UI (#315) -->
        <span class="stat-label">Repositories</span>
        <strong>{{ totalRepositories }}</strong>
        <div class="overview-estimate" role="img" :title="repositoryInfoTitle" :aria-label="repositoryInfoTitle + ' ' + repositoryInfoLabel.join(', ')" data-testid="repository-info">
          <span class="overview-points">{{ repositoryInfoLabel[0] }}</span>
          <span v-for="part in repositoryInfoLabel.slice(1)" :key="part" class="overview-time">{{ part }}</span>
        </div>
        <RepositoryActivity :activities="activities" aggregate />
        <div class="stat-cells">
          <span class="stat-cell repository-active" tabindex="0" :title="activeDefinition" :aria-label="t('{count} aktiva projekt. {definition}', { count: secondary.activeRepositories, definition: activeDefinition })">{{ repositoryCells[0].text }}<span v-if="cellDeltas.activeRepositories" class="cell-delta" :class="cellDeltas.activeRepositories > 0 ? 'up' : 'down'" aria-hidden="true">{{ signedDelta(cellDeltas.activeRepositories) }}</span></span>
          <span class="stat-cell">{{ repositoryCells[1].text }}<span v-if="cellDeltas.backlogRepositories" class="cell-delta" :class="cellDeltas.backlogRepositories > 0 ? 'up' : 'down'" aria-hidden="true">{{ signedDelta(cellDeltas.backlogRepositories) }}</span></span>
        </div>
      </div>
      <button v-if="loggedIn" class="icon-button repository-stat-action" :aria-label="t('Välj repositories')" :title="t('Välj repositories')" @click="emit('chooseRepositories')"><Plus :size="16" aria-hidden="true" /></button>
    </div>
    <div v-for="card in cards" :key="card.key" class="stat" :data-stat="card.key" :class="{ 'stat-positive': deltas[card.key] && outcomes[card.key] === 'positive', 'stat-negative': deltas[card.key] && outcomes[card.key] === 'negative' }">
      <span class="stat-icon" :class="card.style"><component :is="card.icon" :size="20" aria-hidden="true" /></span>
      <div class="stat-content">
        <span class="stat-label">{{ card.label }}</span>
        <strong>{{ counts[card.key] }}<span v-if="deltas[card.key]" class="stat-delta" aria-hidden="true">{{ signedDelta(deltas[card.key]) }}</span><small>{{ card.hint }}</small></strong>
        <OverviewEstimate v-if="card.key !== 'closed'" :groups="estimateGroups" :column="card.key" />
        <div v-else class="overview-estimate" role="img" :title="closedTitle" :aria-label="closedTitle" data-testid="closed-info">
          <span class="overview-points">{{ closedSummary.source === "local" ? "≈ " : "" }}{{ closedSummary.points }} SP</span>
          <span v-if="closedMedian" class="overview-time">{{ closedMedian }}</span>
        </div>
        <div class="stat-cells">
          <span v-for="(cell, index) in card.cells" :key="index" class="stat-cell" :class="cell.className" :title="cell.title">{{ cell.text }}<span v-if="cellDeltas[cell.key]" class="cell-delta" :class="cellDeltas[cell.key]! > 0 ? 'up' : 'down'" aria-hidden="true">{{ signedDelta(cellDeltas[cell.key]!) }}</span></span>
        </div>
      </div>
    </div>
    <div v-if="orchestras" class="stat orchestra-stat" data-stat="orchestras" :title="orchestraTitle">
      <span class="stat-icon orchestras"><Music :size="20" aria-hidden="true" /></span>
      <div class="stat-content">
        <a class="stat-label orchestra-stat-link" href="#orchestras">{{ t("Orkestrar") }}</a>
        <strong>{{ orchestras.names.length }}<small>{{ t(orchestras.names.length === 1 ? "aktiv just nu" : "aktiva just nu") }}</small></strong>
        <div class="overview-estimate">
          <span class="overview-points">{{ t(orchestras.issues === 1 ? "{count} issue" : "{count} issues", { count: orchestras.issues }) }}</span>
          <span v-if="orchestras.stalled" class="overview-time orchestra-stalled">{{ t(orchestras.stalled === 1 ? "{count} möjligen avstannad" : "{count} möjligen avstannade", { count: orchestras.stalled }) }}</span>
        </div>
        <div v-if="orchestras.names.length" class="orchestra-names"><span>{{ orchestras.names[0] }}</span><span v-if="orchestras.names.length > 1">+{{ orchestras.names.length - 1 }}</span></div>
        <div class="stat-cells">
          <span class="stat-cell" :title="t('Väntar på integration')">{{ t("{count} väntar", { count: orchestras.waiting }) }}</span>
          <span class="stat-cell">{{ t("{count} ej påbörjade", { count: orchestras.idle }) }}</span>
        </div>
      </div>
    </div>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</p>
  </section>
</template>
<style scoped>
.stat { transition: background-color .25s, border-color .25s; }
.repository-active:focus-visible { outline: 2px solid var(--green); outline-offset: 3px; border-radius: 3px; }
.stat-content { min-width: 0; flex: 1 1 auto; align-self: stretch; display: flex; flex-direction: column; gap: var(--space-2); }
.stat strong { flex-wrap: wrap; row-gap: var(--space-1); }
.stat strong small { white-space: normal; }
.stat-cells {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin-top: auto;
  padding-top: var(--space-2);
  border-top: 1px solid var(--line);
  font-size: .72rem;
  line-height: 1.4;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.stat-cell { flex: 1 1 max-content; min-width: 0; max-width: 100%; overflow-wrap: normal; position: relative; }
/* Floats over the cell (absolute) so it never shifts layout (#188). */
.cell-delta { position: absolute; top: 0; right: .2rem; font-size: .7rem; font-weight: 700; pointer-events: none; animation: cell-delta-float 2s ease-out forwards; }
.cell-delta.up { color: #19643c; }
.cell-delta.down { color: #943d28; }
:root[data-theme="dark"] .cell-delta.up { color: #8fd5ae; }
:root[data-theme="dark"] .cell-delta.down { color: #f0a58f; }
@keyframes cell-delta-float { 0% { opacity: 0; transform: translateY(0); } 15% { opacity: 1; } 70% { opacity: 1; } 100% { opacity: 0; transform: translateY(-.9rem); } }
.stat-positive { background-color: #eaf6ef; border-color: #65a781; }
.stat-negative { background-color: #fff0ec; border-color: #c8826c; }
.stat-delta { font-size: .75rem; font-weight: 600; color: #53636d; }
.stat-positive .stat-delta { color: #19643c; }
.stat-negative .stat-delta { color: #943d28; }
.overview-estimate { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); margin: 0; font-size: .7rem; line-height: 1.3; font-variant-numeric: tabular-nums; }
.overview-points { color: var(--green); font-weight: 650; white-space: nowrap; }
.overview-estimate { min-width: 0; max-width: 100%; }
.overview-points { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.overview-time { color: var(--text); }
.stat-today { color: #286b51; }
:root[data-theme="dark"] .stat-today { color: #72c89f; }
/* The activity label wraps inside a narrow card instead of running over its edge or the action (#546). */
.stat .repository-activity { min-width: 0; max-width: 100%; }
.stat :deep(.repository-activity-trigger) { min-width: 0; max-width: 100%; white-space: normal; text-align: left; }
/* The whole card opens the Orchestras page (#546). */
.orchestra-stat-link { color: var(--muted); text-decoration: none; }
.orchestra-stat-link::after { content: ""; position: absolute; inset: 0; border-radius: 6px; }
.orchestra-stat-link:focus-visible { outline: none; }
.orchestra-stat-link:focus-visible::after { outline: 2px solid var(--focus); outline-offset: 2px; }
.orchestra-stat:hover { border-color: var(--green); }
.stat-icon.orchestras { background: var(--badge-closed-bg); color: var(--badge-closed-text); }
.orchestra-stalled { color: var(--timeout-text); }
.orchestra-names { display: flex; gap: var(--space-1); min-width: 0; font-size: .72rem; line-height: 1.4; color: var(--text); }
.orchestra-names > :first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stats.has-orchestras { grid-template-columns: repeat(5, minmax(0, 1fr)); }
/* Between phones and wide screens five cards share the row by giving up their icons. */
@media (min-width: 651px) and (max-width: 1250px) { .has-orchestras .stat-icon { display: none; } }
/* Phones (#513): a compact card keeps the same grouping in less height. Icon, figure and label
   share the first row, then the estimate and observed activity; the divided sub-values stay at
   the bottom of the card. */
@media (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  .stat {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    grid-template-rows: auto auto auto 1fr;
    align-items: center;
    gap: 0 var(--space-2);
    padding: var(--space-2) var(--space-3);
    text-align: left;
  }
  .stat-content { display: contents; }
  .stat-icon { grid-area: 1 / 1; width: 28px; height: 28px; }
  .stat strong { grid-area: 1 / 2; font-size: 22px; justify-content: flex-start; }
  .stat-label { grid-area: 1 / 3 / 2 / -1; min-width: 0; padding-right: 0; line-height: 1.2; overflow-wrap: anywhere; }
  .overview-estimate { grid-area: 2 / 1 / 3 / -1; justify-content: flex-start; margin-top: var(--space-1); }
  .orchestra-names { grid-area: 3 / 1 / 4 / -1; margin-top: var(--space-1); }
  .repository-activity { grid-area: 3 / 1 / 4 / -1; margin-top: var(--space-1); }
  .stat-cells { grid-area: 4 / 1 / 5 / -1; align-self: end; margin-top: var(--space-1); padding-top: var(--space-1); }
  .stat-cell { text-align: left; }
}
@media (pointer: coarse), (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  .repository-stat-action { min-width: 44px; min-height: 44px; top: var(--space-1); right: var(--space-1); }
}
@media (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  /* The action ends the activity row, or the estimate row without activity, so "Repositories"
     keeps its row; negative margins keep the 44px target from making the card taller. */
  .repository-stat-action { grid-area: 2 / 4; position: static; margin: calc(-1 * var(--space-2)) calc(-1 * var(--space-2)) calc(-1 * var(--space-2)) 0; }
  .repository-stat:has(.repository-activity) .repository-stat-action { grid-row: 3; }
  .repository-stat:has(.repository-stat-action) .repository-activity,
  .repository-stat:has(.repository-stat-action):not(:has(.repository-activity)) .overview-estimate { grid-column: 1 / 4; }
}
@media (max-width: 650px) {
  .stats.has-orchestras { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .orchestra-stat { grid-column: 1 / -1; }
}
@media (max-width: 360px) { .stat-icon { display: none; } .stat strong { grid-column: 1 / 3; } }
@media (min-width: 651px) and (max-width: 950px) and (max-height: 500px) { .has-orchestras .stat strong { grid-column: 1 / 3; } }
/* The narrowest cards have no room beside the activity label, so the action moves up to the first row. */
@media (max-width: 360px) {
  .repository-stat:has(.repository-activity) .repository-stat-action { grid-row: 1; margin-left: calc(-1 * var(--space-3)); }
  .repository-stat:has(.repository-stat-action) .repository-activity { grid-column: 1 / -1; }
}
@media (min-width: 651px) and (max-width: 950px) and (max-height: 500px) {
  .has-orchestras .repository-stat:has(.repository-activity) .repository-stat-action { grid-row: 1; margin-left: calc(-1 * var(--space-3)); }
  .has-orchestras .repository-stat:has(.repository-stat-action) .repository-activity { grid-column: 1 / -1; }
}
@media (prefers-reduced-motion: reduce) { .stat { transition: none; } .cell-delta { animation: none; transform: none; } }
</style>
