<script setup lang="ts">
import ProjectIcon from "./ProjectIcon.vue";
import { useRepositoryDisplayName } from "../composables/useRepositoryDisplayName";
import { estimateLabel } from "../lib/estimates";
import IssueRelationsView from "./IssueRelations.vue";
import type { IssueRelations } from "../lib/issue-relations";
import IssueDetails from "./IssueDetails.vue";
import IssuePopup from "./IssuePopup.vue";
import IssueCheckStatus from "./IssueCheckStatus.vue";
import type { IssueCheck } from "../lib/lane-freshness";
import { issuePopupRoute } from "../lib/boosterai";
import IssueOrchestra from "./IssueOrchestra.vue";
import IssuePoints from "./IssuePoints.vue";
import IssueTimeRemaining from "./IssueTimeRemaining.vue";
import IssueImplementationTime from "./IssueImplementationTime.vue";
import IssueTimeExplanation from "./IssueTimeExplanation.vue";
import IssueWorkActivity from "./IssueWorkActivity.vue";
import { backlogAgeLabel, closedTimeLabel } from "../lib/time";
import { useIssueClock } from "../composables/useIssueClock";
import { useLanguage } from "../lib/i18n";
import { issueType, issueTypeLabel, type IssueType } from "../lib/issue-type";
const { t, locale } = useLanguage();
import { computed, nextTick, onMounted, onBeforeUnmount, ref, useId, watch } from "vue";
import { repositoryColor, repositoryTextColor } from "../lib/repository-color";
import type { ClosingCommit } from "../lib/commits";
import type { ActivityMarker } from "../lib/activity";
import { issueOrchestras, orchestraName } from "../lib/orchestras";
import {
  ArrowUpRight,
  Clock3,
  CircleCheck,
  Circle,
  ArrowUp,
  Minus,
  ArrowDown,
  CornerDownRight,
  ListTree,
  Bug,
  Star,
  FileText,
  CircleQuestionMark,
  HandHelping,
  Wrench,
  ShieldAlert,
  Hourglass,
  GitMerge,
} from "@lucide/vue";
import { useWorkTime } from "../composables/useWorkTime";
import { useTimeProgress } from "../composables/useTimeProgress";
import { useIssueRelations } from "../composables/useIssueRelations";
import {
  column,
  hidesWorkLabel,
  priority,
  type Issue,
  type IssueComment,
  type Rules,
} from "../lib/model";
defineOptions({ name: "IssueCard" });
const props = defineProps<{
  issue: Issue;
  rules: Rules;
  demo?: boolean;
  celebrate?: boolean;
  repository?: string;
  showRepository?: boolean;
  assignedColor?: string;
  inPopup?: boolean;
  showTimeExplanation?: boolean;
  /** Shown under its orchestra's own heading (#541), which already names it; the popup still does. */
  hideOrchestra?: boolean;
  loadRelations?: (issue: Issue) => Promise<IssueRelations | null>;
  relationsRevision?: number;
  loadCommit?: (issue: Issue) => Promise<ClosingCommit | null>;
  loadComments?: (issue: Issue) => Promise<IssueComment[]>;
  commentsSession?: number;
  commitRetry?: number;
  navigationRevision?: number;
  /** Set to a request revision to open the popup, e.g. from the event history (#490). */
  openRevision?: number;
  recentMove?: ActivityMarker;
  newComments?: number;
  timedOut?: boolean;
  /** Outdated data awaiting a check against GitHub, so time and timeouts are not judged (#553). */
  check?: IssueCheck;
  timeoutOverrunPercent?: number;
  timeoutEstimateMs?: number;
}>();
const repositoryLabel = useRepositoryDisplayName(() => props.repository);
/** Demo issues exist only in this page, so they never open in a BoosterAI window (#531). */
const popupRoute = computed(() => props.demo || !props.repository ? null : issuePopupRoute(props.repository, props.issue.number));
const repositoryStyle = computed(() => {
  if (!props.repository) return undefined;
  const color = props.assignedColor || repositoryColor(props.repository);
  return { "--repository-color": color, "--repository-on-color": repositoryTextColor(color) };
});
const emit = defineEmits<{ read: []; parentSelect: [repository: string, number: number]; childSelect: [repository: string, number: number] }>();
const card = ref<HTMLElement>();
const openButton = ref<HTMLButtonElement>();
const popupOpen = ref(false);
const popupPanelId = "issue-card-popup-" + useId();
const descriptionLabel = computed(() => t("Beskrivning för #{number}: {title}", { number: props.issue.number, title: props.issue.title }));
const popupCardProps = computed(() => {
  const { inPopup: _ignored, ...rest } = props;
  return rest;
});
function openPopup() {
  if (props.inPopup) return;
  popupOpen.value = true;
  emit("read");
}
function closePopup(refocus = false) {
  popupOpen.value = false;
  if (refocus) void nextTick(() => openButton.value?.focus({ preventScroll: true }));
}
watch(() => props.navigationRevision, () => {
  if (popupOpen.value) closePopup(false);
});
watch(() => props.openRevision, revision => { if (revision) openPopup(); });
function openFromSurface(event: MouseEvent) {
  if (props.inPopup || event.defaultPrevented || event.button !== 0) return;
  const target = event.target;
  if (!(target instanceof Element) || target.closest('a, button, input, select, textarea, summary, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"]), .row-popup-backdrop')) return;
  // Dragging/selecting text must never activate the card, including Markdown text.
  if (window.getSelection()?.toString()) return;
  openPopup();
}
const visible = ref(Boolean(props.inPopup));
const { progress, isSubtask, parent } = useIssueRelations(
  () => props.issue,
  () => visible.value,
  () => props.loadRelations,
  () => props.commentsSession,
  () => props.relationsRevision,
  () => props.demo,
);
const commit = ref<ClosingCommit | null>(null);
const commitState = ref<"idle" | "loading" | "loaded" | "error">("idle");
let observer: IntersectionObserver | undefined;
const labelsContainer = ref<HTMLElement>();
const labelsWidth = ref(0);
const labelsOpen = ref(false);
const labelsTooltipId = useId();
watch(() => props.issue.id, () => { labelsOpen.value = false; });
let labelsObserver: ResizeObserver | undefined;
let labelsFrame: number | undefined;
let pendingLabelsWidth = 0;
let revision = 0;
async function loadClosingCommit() {
  if (
    !visible.value ||
    props.demo ||
    !props.loadCommit ||
    props.issue.state !== "closed" ||
    props.issue.pendingClosure ||
    !props.issue.closed_at ||
    commitState.value === "loading" ||
    commitState.value === "loaded"
  )
    return;
  const current = ++revision;
  commitState.value = "loading";
  try {
    const result = await props.loadCommit(props.issue);
    if (current !== revision) return;
    commit.value = result;
    commitState.value = "loaded";
  } catch {
    if (current === revision) commitState.value = "error";
  }
}
watch(
  [
    () => props.issue.id,
    () => props.issue.html_url,
    () => props.issue.state,
    () => props.issue.closed_at,
    () => props.issue.pendingClosure,
    () => props.demo,
    () => props.commentsSession,
  ],
  () => {
    revision++;
    commit.value = null;
    commitState.value = "idle";
    void loadClosingCommit();
  },
);
watch(visible, (value) => {
  if (value && commitState.value === "idle") void loadClosingCommit();
});
watch(() => props.commitRetry, () => {
  if (commitState.value === "error") {
    commitState.value = "idle";
    void loadClosingCommit();
  }
});
onMounted(() => {
  if (props.openRevision) openPopup();
  if (!props.inPopup && labelsContainer.value && typeof ResizeObserver !== "undefined") {
    labelsObserver = new ResizeObserver(([entry]) => {
      if (!entry) return;
      pendingLabelsWidth = entry.contentRect.width;
      if (labelsFrame !== undefined || pendingLabelsWidth === labelsWidth.value) return;
      // Label count changes can change this observed row's height. Apply the latest width
      // after observer delivery so Vue cannot resize the row again in the same delivery (#343).
      labelsFrame = requestAnimationFrame(() => {
        labelsFrame = undefined;
        labelsWidth.value = pendingLabelsWidth;
      });
    });
    labelsObserver.observe(labelsContainer.value);
  }
  if (props.inPopup) {
    visible.value = true;
    void loadClosingCommit();
    return;
  }
  if (!("IntersectionObserver" in window)) {
    visible.value = true;
    return;
  }
  observer = new IntersectionObserver(([entry]) => {
    visible.value = Boolean(entry?.isIntersecting);
  });
  if (card.value) observer.observe(card.value);
});
onBeforeUnmount(() => {
  revision++;
  observer?.disconnect();
  labelsObserver?.disconnect();
  if (labelsFrame !== undefined) cancelAnimationFrame(labelsFrame);
});
const col = computed(() => column(props.issue, props.rules));
// The card's own clock: per second only while its label shows seconds, and only while on screen (#120).
const now = useIssueClock(() => props.issue, () => col.value, () => visible.value, () => props.rules);
const work = useWorkTime(() => props.issue, () => props.rules, now);
// Background fill: elapsed share of the timeout threshold while In progress (#493).
const timeProgress = useTimeProgress({
  get issue() { return props.issue; }, get repository() { return props.repository; }, get inProgress() { return col.value === "progress" && !props.check; },
  get active() { return visible.value; }, get overrunPercent() { return props.timeoutOverrunPercent; }, get timedOut() { return props.timedOut; },
});
const surfaceStyle = computed(() => [repositoryStyle.value, timeProgress.style.value]);
const typeIcons = { bug: Bug, security: ShieldAlert, feature: Star, docs: FileText, question: CircleQuestionMark, help: HandHelping, chore: Wrench };
const type = computed<IssueType | null>(() => issueType(props.issue.labels));
// The label the type icon stands for is not repeated as a chip on the card (#197).
const typeLabel = computed(() => issueTypeLabel(props.issue.labels));
const typeTitle = computed(() => {
  if (!type.value) return undefined;
  const name = {
    bug: t("Bugg"), security: t("Säkerhet"), feature: t("Funktion"), docs: t("Dokumentation"),
    question: t("Fråga"), help: t("Hjälp sökes"), chore: t("Underhåll"),
  }[type.value];
  return t("Typ: {type}", { type: name }) + (col.value === "closed" ? " · " + t("Stängd") : "");
});
// #465: a sub-issue's badge also shows the parent's type; nothing extra when the type is unknown.
const parentTitle = computed(() => {
  const p = parent.value;
  if (!p) return undefined;
  const base = t("Underärende till {parent} · {title}", { parent: (p.repository.toLowerCase() === (props.repository || "").toLowerCase() ? "" : p.repository) + "#" + p.number, title: p.title });
  if (!p.type) return base;
  const name = {
    bug: t("Bugg"), security: t("Säkerhet"), feature: t("Funktion"), docs: t("Dokumentation"),
    question: t("Fråga"), help: t("Hjälp sökes"), chore: t("Underhåll"),
  }[p.type];
  return base + " · " + t("Typ: {type}", { type: name });
});
const rank = computed(() => priority(props.issue, props.rules));
// #540: the owning orchestra has its own field, so its label is not repeated as a chip.
const orchestras = computed(() => {
  const names = issueOrchestras(props.issue);
  return props.hideOrchestra && !props.inPopup && names.length === 1 ? [] : names;
});
const allLabels = computed(() =>
  props.issue.labels.filter((l) => !/^priority\s*:/i.test(l.name) && !orchestraName(l.name) && l !== typeLabel.value && !hidesWorkLabel(col.value, l.name, props.rules)),
);
let labelCanvas: HTMLCanvasElement | undefined;
function labelWidth(name: string) {
  labelCanvas ??= document.createElement("canvas");
  const context = labelCanvas.getContext("2d");
  if (context) context.font = '650 10px "DM Sans", system-ui, sans-serif';
  // Chip border/padding, colour dot and gap; match .card-labels .label below.
  return Math.min(176, Math.ceil(context?.measureText(name).width ?? name.length * 6) + 27);
}
const visibleLabelCount = computed(() => {
  const labels = allLabels.value;
  const available = labelsWidth.value;
  if (!available) return Math.min(1, labels.length);
  const widths = labels.map(label => labelWidth(label.name));
  if (widths.reduce((sum, width) => sum + width, 0) + Math.max(0, labels.length - 1) * 4 <= available) return labels.length;
  let used = 0, count = 0;
  for (const width of widths) {
    // Reserve the +N target, including its 44px touch hit area, before adding a chip.
    if (used + width + (count ? 4 : 0) + 48 > available) break;
    used += width + (count ? 4 : 0);
    count++;
  }
  return Math.max(1, count);
});
const visibleLabels = computed(() => allLabels.value.slice(0, visibleLabelCount.value));
const hiddenLabels = computed(() => allLabels.value.slice(visibleLabelCount.value));
const hiddenLabelsTitle = computed(() => hiddenLabels.value.map(label => label.name).join(", "));
const hiddenLabelsAria = computed(() => t("{count} fler labels: {names}", { count: hiddenLabels.value.length, names: hiddenLabelsTitle.value }));
</script>
<template>
  <article
    ref="card"
    class="issue-card"
    tabindex="-1"
    @click="openFromSurface"
    :data-repository="repository"
    :style="surfaceStyle"
    :class="[col, { 'in-popup': inPopup, 'has-repository': !!repository, 'just-closed': celebrate && col === 'closed' && !inPopup, 'unread-move': recentMove === true, 'unread-created': recentMove === 'created', 'issue-timeout': timedOut && col === 'progress', 'issue-unchecked': check && col === 'progress' && !inPopup, 'time-progress': timeProgress.fraction.value !== null, 'pending-closure': issue.pendingClosure }]"
  >
    <span v-if="check === 'checking' && col === 'progress' && visible && !inPopup" class="check-sweep" aria-hidden="true" />
    <!-- A separate native control keeps nested links/buttons out of its accessibility subtree. -->
    <button v-if="!inPopup" ref="openButton" type="button" class="card-open"
      :aria-label="descriptionLabel" :title="descriptionLabel"
      :aria-expanded="popupOpen" :aria-controls="popupOpen ? popupPanelId : undefined" aria-haspopup="dialog"
      @click="openPopup" />
    <button v-if="recentMove" class="movement-marker" @click="emit('read')"
      :aria-label="recentMove === 'created' ? t('Nyligen skapat i Backlog. Markera som läst') : t('Nyligen flyttad. Markera som läst')">
      {{ recentMove === 'created' ? t('Skapat i Backlog') : t('Flyttad till {column}', { column: col === 'closed' ? t('Stängda') : col === 'progress' ? t('Pågående') : 'Backlog' }) }}
      <span aria-hidden="true">✓</span>
    </button>
    <div class="card-top">
      <div class="card-top-main">
      <ProjectIcon v-if="repository" :repository="repository" :decorative="false" />
      <span class="issue-number"
        ><span v-if="type" class="type-circle" :class="'type-' + type" :title="typeTitle" role="img" :aria-label="typeTitle"
          ><component :is="typeIcons[type]" :size="10" aria-hidden="true" /><CircleCheck v-if="col === 'closed'" class="type-closed" :size="8" aria-hidden="true"
        /></span
        ><span v-else class="type-slot" aria-hidden="true"><CircleCheck v-if="col === 'closed'" :size="13" /><Circle
          v-else
          :size="13"
        /></span>
        <a :href="demo ? undefined : issue.html_url" :aria-disabled="demo || undefined"
          target="_blank" rel="noopener noreferrer" class="card-issue-link"
          :aria-label="t('Öppna #{number} på GitHub', { number: issue.number })"
          :title="t('Öppna #{number} på GitHub', { number: issue.number })"
          @click="emit('read')" @auxclick="emit('read')"
          >#{{ issue.number }}<ArrowUpRight :size="12" aria-hidden="true" /></a></span
      >
      <IssuePoints :issue="issue" :repository="repository" :in-progress="col === 'progress'" :active="visible" />
      <span v-if="repository && showRepository" class="card-repository" :title="repository"><span class="card-repository-name" aria-hidden="true">{{ repositoryLabel }}</span><span class="sr-only">{{ repository }}</span></span>
      </div>
      <div class="card-top-meta">
        <span v-if="isSubtask && parent" class="subtask-badge"
          :title="parentTitle"
        >
          <CornerDownRight :size="12" aria-hidden="true" /><component :is="typeIcons[parent.type]" v-if="parent.type" class="parent-type" :class="'parent-type-' + parent.type" :size="12" aria-hidden="true" />{{ t("Subtask") }}
        </span>
        <span v-if="progress" class="parent-task-badge"
          :title="t('{completed} av {total} underärenden stängda', { completed: progress.completed, total: progress.total })"
          :aria-label="t('{completed} av {total} underärenden stängda', { completed: progress.completed, total: progress.total })"
        >
          <ListTree :size="12" aria-hidden="true" />{{ progress.completed }}/{{ progress.total }} {{ t("klara") }}
        </span>
        <span
          class="priority"
          :class="['high', 'medium', 'low'][rank]"
          :title="t('Prioritet: ') + [t('hög'), 'medium', t('låg')][rank]"
          ><component :is="[ArrowUp, Minus, ArrowDown][rank]" :size="12" />{{
            [t("Hög"), "Medium", t("Låg")][rank]
          }}</span
        >
      </div>
    </div>
    <span class="issue-title" :title="issue.title">{{ issue.title }}</span>
      <IssueOrchestra v-if="inPopup && orchestras.length" :names="orchestras" caption />
      <div v-if="inPopup && allLabels.length" class="row-expanded-labels" role="group" :aria-label="t('Labels')">
        <span
          v-for="label in allLabels"
          :key="label.name"
          class="label"
        >
          <i :style="{ background: '#' + label.color }" aria-hidden="true" />
          <span class="label-text">{{ label.name }}</span>
        </span>
      </div>
      <span v-else-if="!inPopup" v-show="allLabels.length || orchestras.length" class="card-label-line">
        <IssueOrchestra v-if="orchestras.length" :names="orchestras" />
        <span ref="labelsContainer" class="card-labels">
        <span
          v-for="label in visibleLabels"
          :key="label.name"
          class="label"
          :title="label.name"
          ><i :style="{ background: '#' + label.color }" /><span class="label-text">{{ label.name }}</span></span
        >
        <span v-if="hiddenLabels.length" class="card-label-overflow" @keydown.esc="labelsOpen = false" @focusout="labelsOpen = false">
          <button type="button" class="label-more" :title="hiddenLabelsTitle" :aria-label="hiddenLabelsAria" :aria-expanded="labelsOpen" :aria-controls="labelsTooltipId" @click="labelsOpen = !labelsOpen">+{{ hiddenLabels.length }}</button>
          <span v-if="labelsOpen" :id="labelsTooltipId" class="card-label-tooltip" role="tooltip">{{ hiddenLabelsTitle }}</span>
        </span>
        </span>
      </span>
    <IssueRelationsView v-if="repository && !demo" :issue="issue" :repository="repository" :visible="visible"
      :load="loadRelations" :session="commentsSession" :revision="relationsRevision" @parent-select="(repo, number) => emit('parentSelect', repo, number)" />
    <IssueDetails :always-open="inPopup" :sub-issue-progress="progress" :body="issue.body" :issue="issue" :comments="issue.comments" :new-comments="newComments" :load-comments="loadComments" :comments-session="commentsSession" :demo="demo" @read="emit('read')" @child-select="(repo, number) => emit('childSelect', repo, number)">
      <template #metadata>
    <div class="card-bottom">
      <time v-if="col === 'backlog' && Number.isFinite(Date.parse(issue.created_at))" class="backlog-age"
        :datetime="issue.created_at" :title="new Date(issue.created_at).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'long' })">
        {{ backlogAgeLabel(issue.created_at, now, locale) }}
      </time>
      <span v-else-if="col === 'backlog'" class="backlog-age">{{ t("Okänd ålder") }}</span>
      <IssueCheckStatus v-else-if="col === 'progress' && check" :state="check" />
      <span v-else-if="col === 'progress' && work.waiting.value" class="integration-wait" :title="work.waitingTitle.value"
        ><GitMerge :size="12" aria-hidden="true" />{{ t("Väntar på integration") }}</span
      ><span
        v-else-if="col === 'progress'"
        class="timer"
        :title="work.timerTitle.value"
        ><Clock3 :size="12" aria-hidden="true" />{{
          work.label.value ?? t("Starttid okänd")
        }}</span
      ><span v-else-if="col === 'closed' && issue.pendingClosure" class="pending-closure-badge"
        :title="t('Väntar på att GitHub bekräftar att issuet är stängt')"
        ><Hourglass :size="12" aria-hidden="true" />{{ t("Verifierar stängning") }}</span
      ><time
        v-else-if="col === 'closed' && issue.closed_at"
        class="closed-date"
        :datetime="issue.closed_at"
        :title="
          new Date(issue.closed_at).toLocaleString(locale, {
            dateStyle: 'full',
            timeStyle: 'long',
          })
        "
        >{{ closedTimeLabel(issue.closed_at, now, locale) }}</time
      ><span class="assignees"
        ><img
          v-for="person in issue.assignees.slice(0, 3)"
          :key="person.login"
          :src="person.avatar_url"
          :alt="person.login"
          :title="person.login"
          width="22"
          height="22"
      /></span>
      <IssueImplementationTime v-if="col === 'closed' && !issue.pendingClosure" :issue="issue" :repository="repository" />
      <IssueTimeRemaining :class="{ 'awaits-check': check && col === 'progress' }" v-if="col === 'progress' || (col === 'backlog' && issue.sub_issues_summary?.total)" :issue="issue" :repository="repository" :active="visible" :in-progress="col === 'progress'" bar />
    </div>
      </template>
      <template v-if="showTimeExplanation && !demo" #additional>
        <IssueTimeExplanation :issue="issue" :repository="repository" :column="col" />
      </template>
    </IssueDetails>
    <IssueWorkActivity v-if="!check" :issue="issue" :rules="rules" :now="now" />
    <div v-if="timedOut && col === 'progress' && work.label.value" class="timeout-warning">
      <p>{{ t("Pågående i {duration}, över estimatet {estimate} plus {percent} %.", { duration: work.label.value, estimate: estimateLabel(timeoutEstimateMs ?? 0), percent: timeoutOverrunPercent ?? 25 }) }}</p>
    </div>

    <div
      v-if="col === 'closed' && !demo && loadCommit && (commitState === 'loading' || (commitState === 'loaded' && commit))"
      class="closing-commit"
      aria-live="polite"
    >
      <span v-if="commitState === 'loading'">{{
        t("Hämtar stängande commit…")
      }}</span>
      <template v-else-if="commitState === 'loaded' && commit">
        <a
          :href="commit.url"
          target="_blank"
          rel="noopener noreferrer"
          :title="commit.sha || undefined"
        >
          {{
            commit.kind === "pull-request"
              ? t("Mergad PR #{number}", {
                  number: commit.pullRequestNumber ?? "",
                })
              : t("Stängande commit")
          }}
          <code v-if="commit.sha">{{ commit.sha.slice(0, 7) }}</code
          ><ArrowUpRight :size="12" />
        </a>
        <span
          v-if="commit.additions !== null || commit.deletions !== null"
          class="commit-diff"
          :aria-label="t('Ändrade rader')"
        >
          <span v-if="commit.additions !== null" class="additions"
            >+{{ commit.additions }}</span
          >
          <span v-if="commit.deletions !== null" class="deletions"
            >−{{ commit.deletions }}</span
          >
        </span>
      </template>
    </div>
    <IssuePopup
      v-if="!inPopup"
      :open="popupOpen"
      :panel-id="popupPanelId"
      :title="issue.title"
      :route="popupRoute"
      @close="closePopup"
    >
      <IssueCard
        v-bind="popupCardProps"
        in-popup
        @read="emit('read')"
        @parent-select="(repo, num) => emit('parentSelect', repo, num)"
        @child-select="(repo, num) => emit('childSelect', repo, num)"
      />
    </IssuePopup>
  </article>
</template>

<style scoped>
.issue-card:has(> .card-open) { position: relative; cursor: pointer; }
/* Pointer events reach the real content; keyboard activation uses the native button. */
.card-open { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; border-radius: inherit; background: transparent; pointer-events: none; }
.card-open:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

.card-issue-link { display: inline-flex; align-items: center; gap: var(--space-1); color: inherit; }
.card-issue-link:hover { color: var(--green); text-decoration: underline; }
.card-issue-link:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: var(--space-1); }
@media (pointer: coarse) { .card-issue-link { min-width: 44px; min-height: 44px; } }

.card-top-meta { display: flex; align-items: center; gap: var(--space-1); flex-wrap: wrap; }
.subtask-badge, .parent-task-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-1);
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  line-height: 12px;
  white-space: nowrap;
}
.subtask-badge svg, .parent-task-badge svg { flex: 0 0 12px; }
.subtask-badge {
  background: var(--hover, #edf0f2);
  color: var(--muted, #627179);
}
.parent-task-badge {
  color: var(--green, #147d69);
  background: color-mix(in srgb, var(--green) 12%, var(--surface));
}
:root[data-theme="dark"] .parent-task-badge {
  color: var(--accent-green, #3fbc9c);
  background: var(--tint-green, #173a2b);
}
.issue-card.has-repository { position: relative; }
.issue-card.has-repository::after { content: ""; position: absolute; top: 6px; bottom: 6px; right: 0; width: 3px; border-radius: 3px; background: var(--repository-color); pointer-events: none; }
.card-repository { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; min-width: 0; padding: 1px 6px; border: 1px solid color-mix(in srgb, var(--repository-color) 50%, white); border-radius: 5px; background: color-mix(in srgb, var(--repository-color) 18%, white); color: var(--text); font-size: 10px; line-height: 1.4; }
.card-repository-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card-repository i { width: 9px; height: 9px; flex-shrink: 0; border-radius: 50%; background: var(--repository-color); }

.backlog-age {
  font-size: 10px;
  color: var(--faint);
}
.issue-card.unread-move { border-color: var(--unread-move-border); box-shadow: 0 0 0 2px var(--unread-move-ring); background: var(--unread-move-bg); }
.issue-card.unread-created { border-color: var(--unread-created-border); box-shadow: 0 0 0 2px var(--unread-created-ring); background: var(--unread-created-bg); }
.issue-card.issue-timeout { border-color: var(--timeout-border); background: var(--timeout-bg); box-shadow: 0 0 0 2px var(--timeout-ring); }
.timeout-warning { color: var(--timeout-text); font-size: .75rem; line-height: 1.5; }
.timeout-warning p { margin: .7rem 0 .4rem; }
.movement-marker { display: flex; width: 100%; justify-content: space-between; align-items: center; gap: .4rem; border: 0; border-radius: .35rem; padding: .35rem .5rem; margin-bottom: .6rem; background: var(--marker-move-bg); color: var(--marker-move-text); font-size: .72rem; font-weight: 700; cursor: pointer; }
.movement-marker:focus-visible { outline: 2px solid var(--marker-move-text); outline-offset: 2px; }
.unread-created .movement-marker { background: var(--marker-created-bg); color: var(--marker-created-text); }
.unread-created .movement-marker:focus-visible { outline-color: var(--marker-created-text); }
.closing-commit {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.65rem;
  color: var(--muted);
  font-size: 0.7rem;
  line-height: 1.5;
}
.closing-commit a {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3rem;
  text-decoration: underline;
  text-underline-offset: 0.15rem;
}
.closing-commit code {
  font-size: 0.7rem;
}
.commit-diff {
  display: inline-flex;
  gap: 0.4rem;
  font-variant-numeric: tabular-nums;
}
.additions {
  color: var(--diff-add);
}
.deletions {
  color: var(--diff-del);
}
.closing-commit button {
  border: 1px solid var(--line);
  border-radius: 0.3rem;
  background: var(--surface);
  padding: 0.15rem 0.4rem;
  font-size: inherit;
}
</style>
