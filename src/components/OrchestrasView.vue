<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Activity, CircleDashed, GitMerge, Layers3, Music, SquareTerminal, TriangleAlert } from "@lucide/vue";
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
  cardProps: (lane: Lane, issue: Issue, showRepository?: boolean) => CardPropsResult;
  rowProps: (lane: Lane, issue: Issue, showRepository?: boolean) => RowPropsResult;
}>();
const emit = defineEmits<{
  "update:repository": [value: string | null];
  read: [repository: string, issue: Issue];
  parentSelect: [repository: string, number: number];
}>();
const { t, locale } = useLanguage();
const clock = useNow(at => untilNext(at, 60000), { board: true });
// New data is read with the current time rather than the last minute's.
const all = computed(() => { const at = clock.value; return listOrchestras(props.lanes, props.rules, Math.max(at, boardNow())); });

const showAll = ref(false);
/** The orchestras for the Active/All choice, each with only the issues that choice covers. */
const listed = computed<Orchestra[]>(() => showAll.value ? all.value : all.value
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
  const name = lane.repo.full_name, orchestras = inProject(listed.value, name);
  return orchestras.length || name === props.repository ? [{ name, orchestras: orchestras.length, issues: issueCount(orchestras) }] : [];
}));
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
  const orchestra = all.value.find(item => item.key === pending);
  if (!orchestra) return;
  pending = null;
  if (!isWorking(orchestra.state)) showAll.value = true;
  if (props.repository && !orchestra.entries.some(entry => entry.lane.repo.full_name === props.repository)) emit("update:repository", null);
  void nextTick(() => {
    const panel = document.getElementById(orchestraRoute(orchestra.name).slice(1));
    panel?.scrollIntoView({ block: "start" });
    panel?.focus({ preventScroll: true });
  });
}
onMounted(() => {
  watch(() => props.target, target => { pending = target ? orchestraKey(target.name) : null; followTarget(); }, { immediate: true });
  watch(all, followTarget);
});
</script>

<template>
  <section class="orchestras-view">
    <header class="orchestras-heading">
      <h1>{{ t("Orkestrar") }}<span class="heading-dot">.</span></h1>
      <div class="board-grouping-toggle orchestras-scope" role="group" :aria-label="t('Vilka orkestrar som visas')">
        <button type="button" :aria-pressed="!showAll" :title="t('Orkestrar och issues med pågående arbete')" @click="showAll = false">{{ t("Aktiva") }}</button>
        <button type="button" :aria-pressed="showAll" :title="t('Alla öppna issues som en orkester äger')" @click="showAll = true">{{ t("Alla öppna") }}</button>
      </div>
    </header>
    <div v-if="projects.length" class="orchestras-projects" role="group" :aria-label="t('Orkestrar per projekt')">
      <button type="button" class="orchestras-project" :aria-pressed="repository === null" @click="emit('update:repository', null)">
        <Layers3 :size="16" aria-hidden="true" /><span class="orchestras-project-name">{{ t("Alla projekt") }}</span>
        <span class="orchestras-project-count">{{ orchestraCount(listed.length) }} · {{ issuesLabel(issueCount(listed)) }}</span>
      </button>
      <button v-for="project in projects" :key="project.name" type="button" class="orchestras-project" :data-repository="project.name" :title="project.name"
        :aria-pressed="repository === project.name" @click="emit('update:repository', repository === project.name ? null : project.name)">
        <ProjectIcon :repository="project.name" :size="16" /><span class="orchestras-project-name">{{ displayName(project.name) }}</span>
        <span class="orchestras-project-count">{{ orchestraCount(project.orchestras) }} · {{ issuesLabel(project.issues) }}</span>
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
          <time v-if="Number.isFinite(orchestra.updatedAt)" :datetime="new Date(orchestra.updatedAt).toISOString()" :title="t('Senaste synliga aktivitet på GitHub: {time}', { time: new Date(orchestra.updatedAt).toLocaleString(locale) })"
            >{{ commentTimeLabel(new Date(orchestra.updatedAt).toISOString(), Math.max(clock, orchestra.updatedAt), locale) }}</time>
        </span>
        <button v-if="hosted.get(orchestra.key)?.canOpen" type="button" class="button small orchestra-open" :aria-label="t('Öppna {name} i BoosterAI', { name: orchestra.name })" @click="openHostOrchestra(host, hosted.get(orchestra.key)!.id)">
          <SquareTerminal :size="16" aria-hidden="true" />{{ t("Öppna i BoosterAI") }}
        </button>
      </header>
      <ul class="issue-rows">
        <IssueRow v-for="{ lane, issue } in orchestra.entries" :key="lane.repo.full_name + '#' + issue.number"
          v-bind="rowProps(lane, issue, true)" hide-orchestra @read="emit('read', lane.repo.full_name, issue)">
          <IssueCard v-bind="cardProps(lane, issue, true)" in-popup show-time-explanation @read="emit('read', lane.repo.full_name, issue)"
            @parent-select="(repo, number) => emit('parentSelect', repo, number)" @child-select="(repo, number) => emit('parentSelect', repo, number)" />
        </IssueRow>
      </ul>
    </article>
    <div v-if="!shown.length" class="empty-state" role="status">
      <Music :size="32" aria-hidden="true" />
      <h2>{{ loading ? t("Hämtar ditt flöde") : all.length ? t("Inga aktiva orkestrar här just nu") : t("Inga orkestrar ännu") }}</h2>
      <p v-if="!loading">{{ all.length ? t("Byt till Alla öppna eller Alla projekt för att se fler.") : t("En orkester syns här när den märker ett öppet issue med labeln orkester: följt av sitt namn.") }}</p>
    </div>
  </section>
</template>

<style scoped>
.orchestras-view { min-width: 0; }
.orchestras-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3); margin-bottom: var(--space-4); }
.orchestras-heading h1 { margin: 0; font-size: 33px; }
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
.orchestra-open { display: inline-flex; align-items: center; gap: var(--space-1); }
@media (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  .orchestras-heading { margin-bottom: var(--space-3); }
  .orchestras-heading h1 { font-size: 22px; }
  .orchestras-projects { grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); }
  .orchestra-panel { padding: var(--space-2); }
  .orchestra-panel-header h2 { flex: 1 1 calc(100% - var(--space-6)); }
}
@media (pointer: coarse), (max-width: 650px), (max-width: 950px) and (max-height: 500px) {
  .orchestras-scope button, .orchestras-project, .orchestra-open { min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) { .orchestras-project { transition: none; } }
</style>
