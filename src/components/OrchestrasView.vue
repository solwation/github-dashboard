<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Activity, CircleCheck, CircleDashed, GitMerge, Layers3, Music, SquareTerminal, TriangleAlert } from "@lucide/vue";
import BoardModeToggle from "./BoardModeToggle.vue";
import FullscreenOptions from "./FullscreenOptions.vue";
import IssueCard from "./IssueCard.vue";
import IssueRow from "./IssueRow.vue";
import ProjectIcon from "./ProjectIcon.vue";
import type { CardPropsResult, RowPropsResult } from "./BoardColumn.vue";
import { untilNext, useNow } from "../composables/useNow";
import { provideRepositoryDisplayNames } from "../composables/useRepositoryDisplayName";
import { boosterOrchestraHost, openHostOrchestra, watchHostOrchestras, type HostOrchestra, type HostOrchestraState } from "../lib/boosterai";
import { boardNow } from "../lib/clock";
import { useLanguage } from "../lib/i18n";
import type { Issue, Lane, Rules } from "../lib/model";
import { orchestraClosures, type OrchestraHistory } from "../lib/orchestra-closures";
import { isWorking, listOrchestras, orchestraKey, orchestraRoute, type Orchestra, type OrchestraState } from "../lib/orchestras";
import { sidebarRepositoryDisplayName, type RepositoryOwnerDisplay } from "../lib/repository-display-name";
import { commentTimeLabel } from "../lib/time";

/**
 * The Orchestras page (#542): who works on what, read from the issues already on the board. The state is
 * GitHub evidence; a BoosterAI host can add what it knows about the running session (#543).
 */
const props = defineProps<{
  lanes: Lane[];
  rules: Record<string, Rules>;
  /** The project the page is limited to; null for all. */
  repository: string | null;
  /** The orchestra named by the address `#orchestras/<name>`; a new object for each navigation. */
  target: { name: string } | null;
  ownerDisplay: RepositoryOwnerDisplay;
  /** Collected issue events per repository (#544); a repository is absent until they are loaded. */
  histories: ReadonlyMap<string, OrchestraHistory>;
  historiesLoading: boolean;
  /** The board's Cards/List choice, shared with Overview (#545). */
  list: boolean;
  /** Full screen (#548) leaves the choices and the orchestras; App owns the mode and its buttons. */
  fullscreen: boolean;
  cardProps: (lane: Lane, issue: Issue, showRepository?: boolean) => CardPropsResult;
  rowProps: (lane: Lane, issue: Issue, showRepository?: boolean) => RowPropsResult;
}>();
const emit = defineEmits<{
  "update:repository": [value: string | null];
  "update:list": [value: boolean];
  read: [repository: string, issue: Issue];
  parentSelect: [repository: string, number: number];
}>();
defineSlots<{ handle(): unknown; fullscreen(): unknown }>();
const { t, locale } = useLanguage();
const heading = ref<HTMLElement | null>(null);
function chooseProject(name: string | null) {
  emit("update:repository", name);
  // In full screen the project buttons go away with the limit; keep keyboard focus in the toolbar.
  if (props.fullscreen && !name) heading.value?.querySelector<HTMLElement>(".board-fullscreen-toggle")?.focus();
}
const clock = useNow(at => untilNext(at, 60000), { board: true });
// New data is read with the current time rather than the last minute's.
const all = computed(() => { const at = clock.value; return listOrchestras(props.lanes, props.rules, Math.max(at, boardNow())); });

type Scope = "active" | "open" | "finished";
const scope = ref<Scope>("active");
const closures = computed(() => orchestraClosures(props.lanes, props.histories));
/** Orchestras that closed issues and own no open one, latest closing first (#544). */
const finished = computed(() => {
  if (props.historiesLoading) return [];
  const open = new Set(all.value.map(orchestra => orchestra.key));
  return [...closures.value.values()].filter(item => item.repositories.size && !open.has(item.key)).sort((a, b) => b.last - a.last);
});
const inFinishedProject = (repository: string | null) => finished.value.filter(item => repository === null || item.repositories.has(repository));
const finishedShown = computed(() => scope.value === "finished" ? inFinishedProject(props.repository) : []);
const sum = (repositories: ReadonlyMap<string, number>, repository: string | null) =>
  repository === null ? [...repositories.values()].reduce((total, count) => total + count, 0) : repositories.get(repository) ?? 0;
/** Closed issues in the chosen project or all; null while they load or when no events could be read. */
function closedCount(orchestra: Orchestra): number | null {
  const known = props.repository === null ? props.histories.size > 0 : props.histories.has(props.repository);
  return known && !props.historiesLoading ? sum(closures.value.get(orchestra.key)?.repositories ?? new Map(), props.repository) : null;
}
/** Events are missing or cut off somewhere the count reads, so it is a lower bound. */
const partial = computed(() => props.lanes.some(lane => (props.repository === null || lane.repo.full_name === props.repository) && !props.histories.get(lane.repo.full_name)?.complete));
const closedLabel = (count: number) => t(partial.value ? "minst {count} stängda" : count === 1 ? "{count} stängd" : "{count} stängda", { count });
function closedHint(key: string) {
  const since = closures.value.get(key)?.since ?? NaN;
  return Number.isFinite(since)
    ? t("Issues som orkestern har stängt sedan den först syntes {time}. Räknat ur GitHubs händelser, högst 30 dagar tillbaka.", { time: new Date(since).toLocaleString(locale.value) })
    : t("Issues som orkestern har stängt. Räknat ur GitHubs händelser, högst 30 dagar tillbaka.");
}
/** The orchestras for the Active/All open choice, each with only the issues that choice covers. */
const listed = computed<Orchestra[]>(() => scope.value === "finished" ? [] : scope.value === "open" ? all.value : all.value
  .filter(orchestra => isWorking(orchestra.state))
  .map(orchestra => ({ ...orchestra, entries: orchestra.entries.filter(entry => isWorking(entry.state)) })));
const inProject = (orchestras: Orchestra[], repository: string | null) => repository === null ? orchestras : orchestras.flatMap(orchestra => {
  const entries = orchestra.entries.filter(entry => entry.lane.repo.full_name === repository);
  return entries.length ? [{ ...orchestra, entries, state: entries[0]!.state }] : [];
});
const shown = computed(() => inProject(listed.value, props.repository));
const issueCount = (orchestras: Orchestra[]) => new Set(orchestras.flatMap(orchestra => orchestra.entries.map(entry => entry.issue.html_url))).size;
/** Orchestras per project, in the board's order; a chosen project stays so the choice can be undone. */
const projects = computed(() => props.lanes.flatMap(lane => {
  if (scope.value === "finished") {
    const items = inFinishedProject(lane.repo.full_name);
    return items.length || lane.repo.full_name === props.repository
      ? [{ name: lane.repo.full_name, orchestras: items.length, detail: closedLabel(items.reduce((total, item) => total + sum(item.repositories, lane.repo.full_name), 0)) }] : [];
  }
  const name = lane.repo.full_name, orchestras = inProject(listed.value, name);
  return orchestras.length || name === props.repository ? [{ name, orchestras: orchestras.length, detail: issuesLabel(issueCount(orchestras)) }] : [];
}));
const totals = computed(() => scope.value === "finished"
  ? { orchestras: finished.value.length, detail: closedLabel(finished.value.reduce((total, item) => total + sum(item.repositories, null), 0)) }
  : { orchestras: listed.value.length, detail: issuesLabel(issueCount(listed.value)) });
// Every project is listed together here, whatever grouping the board has.
const repositoryNames = computed(() => props.lanes.map(lane => lane.repo.full_name));
provideRepositoryDisplayNames(() => repositoryNames.value, () => true);
const displayName = (repository: string) => sidebarRepositoryDisplayName(repository, repositoryNames.value, props.ownerDisplay);
const orchestraCount = (count: number) => t(count === 1 ? "{count} orkester" : "{count} orkestrar", { count });
const issuesLabel = (count: number) => t(count === 1 ? "{count} issue" : "{count} issues", { count });
const loading = computed(() => props.lanes.some(lane => lane.loading));

const states: Record<OrchestraState, { icon: typeof Activity; label: () => string; hint: () => string }> = {
  active: { icon: Activity, label: () => t("Aktiv"), hint: () => t("Har minst ett issue med arbetslabel på GitHub.") },
  stalled: { icon: TriangleAlert, label: () => t("Möjligen avstannad"), hint: () => t("Arbetslabel finns men ingen synlig aktivitet på minst 60 minuter. Orkestern kan ha stannat eller arbeta utan att uppdatera GitHub.") },
  waiting: { icon: GitMerge, label: () => t("Väntar på integration"), hint: () => t("Arbetet är överlämnat och väntar på att integreras.") },
  idle: { icon: CircleDashed, label: () => t("Ej påbörjad"), hint: () => t("Orkestern äger öppna issues men inget har arbetslabel.") },
};

const host = boosterOrchestraHost();
const hosted = ref(new Map<string, HostOrchestra>());
const hostStates: Record<HostOrchestraState, () => string> = {
  working: () => t("arbetar"), waiting: () => t("bevakar"), blocked: () => t("behöver dig"), idle: () => t("vilar"),
};
const stopWatching = watchHostOrchestras(host, orchestras => { hosted.value = new Map(orchestras.map(item => [orchestraKey(item.id), item])); });
onBeforeUnmount(stopWatching);

// An address naming an orchestra shows it even when a filter would hide it, once its data is loaded.
let pending: string | null = null;
function followTarget() {
  if (pending === null) return;
  const orchestra = all.value.find(item => item.key === pending), done = orchestra ? undefined : finished.value.find(item => item.key === pending);
  const found = orchestra ?? done;
  if (!found) return;
  pending = null;
  if (done) scope.value = "finished";
  else if (scope.value === "finished" || !isWorking(orchestra!.state)) scope.value = isWorking(orchestra!.state) ? "active" : "open";
  if (props.repository && !(done ? done.repositories.has(props.repository) : orchestra!.entries.some(entry => entry.lane.repo.full_name === props.repository))) emit("update:repository", null);
  void nextTick(() => {
    const panel = document.getElementById(orchestraRoute(found.name).slice(1));
    panel?.scrollIntoView({ block: "start" });
    panel?.focus({ preventScroll: true });
  });
}
onMounted(() => {
  watch(() => props.target, target => { pending = target ? orchestraKey(target.name) : null; followTarget(); }, { immediate: true });
  watch([all, finished], followTarget);
});
</script>

<template>
  <section class="orchestras-view" :class="{ 'is-fullscreen': fullscreen }">
    <header ref="heading" class="orchestras-heading">
      <slot name="handle" />
      <h1>{{ t("Orkestrar") }}<span class="heading-dot">.</span></h1>
      <FullscreenOptions :on="fullscreen"><div class="orchestras-choices">
        <div class="board-grouping-toggle orchestras-scope" role="group" :aria-label="t('Vilka orkestrar som visas')">
          <button type="button" :aria-pressed="scope === 'active'" :title="t('Orkestrar och issues med pågående arbete')" @click="scope = 'active'">{{ t("Aktiva") }}</button>
          <button type="button" :aria-pressed="scope === 'open'" :title="t('Alla öppna issues som en orkester äger')" @click="scope = 'open'">{{ t("Alla öppna") }}</button>
          <button v-if="finished.length || scope === 'finished'" type="button" :aria-pressed="scope === 'finished'" :title="t('Orkestrar som har stängt issues och inte äger några öppna')" @click="scope = 'finished'">{{ t("Avslutade") }}</button>
        </div>
        <BoardModeToggle v-if="scope !== 'finished'" :list="list" :label="t('Visningsläge för orkestrar')" @update:list="emit('update:list', $event)" />
      </div></FullscreenOptions>
      <slot name="fullscreen" />
    </header>
    <div v-if="projects.length" v-show="!fullscreen || repository" class="orchestras-projects" role="group" :aria-label="t('Orkestrar per projekt')">
      <button type="button" class="orchestras-project" :aria-pressed="repository === null" @click="chooseProject(null)">
        <Layers3 :size="16" aria-hidden="true" /><span class="orchestras-project-name">{{ t("Alla projekt") }}</span>
        <span class="orchestras-project-count">{{ orchestraCount(totals.orchestras) }} · {{ totals.detail }}</span>
      </button>
      <button v-for="project in projects" :key="project.name" type="button" class="orchestras-project" :data-repository="project.name" :title="project.name"
        :aria-pressed="repository === project.name" @click="chooseProject(repository === project.name ? null : project.name)">
        <ProjectIcon :repository="project.name" :size="16" /><span class="orchestras-project-name">{{ displayName(project.name) }}</span>
        <span class="orchestras-project-count">{{ orchestraCount(project.orchestras) }} · {{ project.detail }}</span>
      </button>
    </div>
    <article v-for="orchestra in shown" :id="orchestraRoute(orchestra.name).slice(1)" :key="orchestra.key" class="orchestra-panel" tabindex="-1" :aria-label="orchestra.name" :data-state="orchestra.state">
      <header class="orchestra-panel-header">
        <Music :size="16" aria-hidden="true" />
        <h2 :title="orchestra.name">{{ orchestra.name }}</h2>
        <span class="orchestra-state" :class="orchestra.state" :title="states[orchestra.state].hint()"><component :is="states[orchestra.state].icon" :size="12" aria-hidden="true" />{{ states[orchestra.state].label() }}</span>
        <span v-if="hosted.get(orchestra.key)" class="orchestra-state host" :title="t('Läget i BoosterAI, där orkestern körs')"><SquareTerminal :size="12" aria-hidden="true" />BoosterAI: {{ hostStates[hosted.get(orchestra.key)!.state]() }}</span>
        <span class="orchestra-panel-meta">
          <span>{{ issuesLabel(orchestra.entries.length) }}</span>
          <span v-if="closedCount(orchestra) !== null" class="orchestra-closed" :title="closedHint(orchestra.key)"><CircleCheck :size="12" aria-hidden="true" />{{ closedLabel(closedCount(orchestra)!) }}</span>
          <time v-if="Number.isFinite(orchestra.updatedAt)" :datetime="new Date(orchestra.updatedAt).toISOString()" :title="t('Senaste synliga aktivitet på GitHub: {time}', { time: new Date(orchestra.updatedAt).toLocaleString(locale) })"
            >{{ commentTimeLabel(new Date(orchestra.updatedAt).toISOString(), Math.max(clock, orchestra.updatedAt), locale) }}</time>
        </span>
        <button v-if="hosted.get(orchestra.key)?.canOpen" type="button" class="button small orchestra-open" :aria-label="t('Öppna {name} i BoosterAI', { name: orchestra.name })" @click="openHostOrchestra(host, hosted.get(orchestra.key)!.id)">
          <SquareTerminal :size="16" aria-hidden="true" />{{ t("Öppna i BoosterAI") }}
        </button>
      </header>
      <ul v-if="list" class="issue-rows">
        <IssueRow v-for="{ lane, issue } in orchestra.entries" :key="lane.repo.full_name + '#' + issue.number"
          v-bind="rowProps(lane, issue, true)" hide-orchestra @read="emit('read', lane.repo.full_name, issue)">
          <IssueCard v-bind="cardProps(lane, issue, true)" in-popup show-time-explanation @read="emit('read', lane.repo.full_name, issue)"
            @parent-select="(repo, number) => emit('parentSelect', repo, number)" @child-select="(repo, number) => emit('parentSelect', repo, number)" />
        </IssueRow>
      </ul>
      <div v-else class="orchestra-cards">
        <IssueCard v-for="{ lane, issue } in orchestra.entries" :key="lane.repo.full_name + '#' + issue.number" v-bind="cardProps(lane, issue, true)" hide-orchestra show-time-explanation
          @read="emit('read', lane.repo.full_name, issue)" @parent-select="(repo, number) => emit('parentSelect', repo, number)" @child-select="(repo, number) => emit('parentSelect', repo, number)" />
      </div>
    </article>
    <article v-for="orchestra in finishedShown" :id="orchestraRoute(orchestra.name).slice(1)" :key="orchestra.key" class="orchestra-panel finished" tabindex="-1" :aria-label="orchestra.name" data-state="finished">
      <header class="orchestra-panel-header">
        <Music :size="16" aria-hidden="true" />
        <h2 :title="orchestra.name">{{ orchestra.name }}</h2>
        <span class="orchestra-panel-meta">
          <span class="orchestra-closed" :title="closedHint(orchestra.key)"><CircleCheck :size="12" aria-hidden="true" />{{ closedLabel(sum(orchestra.repositories, repository)) }}</span>
          <time :datetime="new Date(orchestra.last).toISOString()" :title="t('Senaste stängning: {time}', { time: new Date(orchestra.last).toLocaleString(locale) })">{{ commentTimeLabel(new Date(orchestra.last).toISOString(), Math.max(clock, orchestra.last), locale) }}</time>
        </span>
      </header>
    </article>
    <div v-if="!shown.length && !finishedShown.length" class="empty-state" role="status">
      <Music :size="32" aria-hidden="true" />
      <h2>{{ loading ? t("Hämtar ditt flöde") : scope === "finished" ? t("Inga avslutade orkestrar här") : all.length ? t("Inga aktiva orkestrar här just nu") : t("Inga orkestrar ännu") }}</h2>
      <p v-if="!loading">{{ all.length || scope === "finished" ? t("Byt till Alla öppna eller Alla projekt för att se fler.") : t("En orkester syns här när den märker ett öppet issue med labeln orkester: följt av sitt namn.") }}</p>
    </div>
  </section>
</template>

<style scoped>
.orchestras-view { min-width: 0; }
.orchestras-heading { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); margin-bottom: var(--space-4); }
.orchestras-heading h1 { margin: 0 auto 0 0; font-size: 33px; }
.orchestras-projects { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: var(--space-2); margin-bottom: var(--space-4); }
.orchestras-project { display: grid; grid-template-columns: 16px minmax(0, 1fr); align-items: center; gap: 0 var(--space-2); min-width: 0; padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--text); font: inherit; font-size: 12px; text-align: left; cursor: pointer; transition: border-color .15s; }
.orchestras-project:hover { border-color: var(--green); }
.orchestras-project[aria-pressed="true"] { border-color: var(--green); box-shadow: inset 0 0 0 1px var(--green); }
.orchestras-project:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.orchestras-project > :first-child { grid-row: 1 / span 2; }
.orchestras-project-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.orchestras-project-count { grid-column: 2; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.orchestra-panel { margin-bottom: var(--space-3); padding: var(--space-3); border: 1px solid var(--line); border-radius: 10px; background: var(--surface); scroll-margin-top: calc(var(--topbar-height, 0px) + var(--space-2)); }
.orchestra-panel:focus { outline: none; }
.orchestra-panel:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.orchestra-panel-header { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); min-width: 0; margin-bottom: var(--space-2); }
.orchestra-panel-header > svg { flex: 0 0 var(--icon-sm); color: var(--muted); }
.orchestra-panel-header h2 { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 1.4; }
.orchestra-state { display: inline-flex; align-items: center; gap: var(--space-1); padding: 2px var(--space-2); border-radius: 4px; background: var(--badge-bg); color: var(--badge-text); font-size: 10px; font-weight: 650; line-height: 1.4; white-space: nowrap; }
.orchestra-state svg { flex: 0 0 var(--icon-xs); }
.orchestra-state.active { background: var(--badge-progress-bg); color: var(--badge-progress-text); }
.orchestra-state.stalled { background: var(--timeout-bg); color: var(--timeout-text); }
.orchestra-state.waiting { background: var(--badge-waiting-bg); color: var(--badge-waiting-text); }
.orchestra-state.host { background: var(--badge-closed-bg); color: var(--badge-closed-text); }
.orchestra-panel-meta { display: inline-flex; align-items: center; gap: var(--space-3); margin-left: auto; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.orchestra-closed { display: inline-flex; align-items: center; gap: var(--space-1); }
.orchestra-closed svg { flex: 0 0 var(--icon-xs); color: var(--badge-closed-text); }
.orchestras-choices { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
.orchestra-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); align-items: start; gap: var(--space-2); }
.orchestra-panel.finished .orchestra-panel-header { margin-bottom: 0; }
.orchestra-open { display: inline-flex; align-items: center; gap: var(--space-1); }
/* Full screen (#548): the choices fill the row, with Cards/List beside the X as in Overview; phones use the menu (#550). */
.is-fullscreen .orchestras-heading { margin-bottom: var(--space-2); }
.is-fullscreen .orchestras-choices { flex: 1 1 0; }
.is-fullscreen .orchestras-project[aria-pressed="false"] { display: none; }
@media (min-width: 651px) and (min-height: 501px), (min-width: 951px) {
  .is-fullscreen .orchestras-heading h1 { display: none; }
  .is-fullscreen .orchestras-choices :deep(.board-mode-toggle) { margin-left: auto; }
}
@media (max-width: 650px) {
  /* The button ends the title row, so it stays put when full screen starts; the choices take the next row. */
  .orchestras-heading { gap: var(--space-2); }
  .orchestras-heading .orchestras-choices { order: 1; flex: 1 1 100%; }
}
@media (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  .orchestras-heading { margin-bottom: var(--space-3); }
  .orchestras-heading h1 { font-size: 22px; }
  .orchestras-projects { grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); }
  .orchestra-panel { padding: var(--space-2); }
  .orchestra-panel-header h2 { flex: 1 1 calc(100% - var(--space-6)); }
}
@media (pointer: coarse), (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  .orchestras-choices :deep(button) { min-width: 44px; min-height: 44px; }
  .orchestras-project, .orchestra-open { min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) { .orchestras-project { transition: none; } }
</style>
