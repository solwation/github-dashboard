<script setup lang="ts">
import ProjectIcon from "./ProjectIcon.vue";
import { estimateLabel } from "../lib/estimates";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { ArrowDown, ArrowUp, Plus, Bug, CircleCheck, CircleQuestionMark, Clock3, CornerDownRight, FileText, GitMerge, HandHelping, Hourglass, ListTree, MessageCircle, Minus, ShieldAlert, Star, Wrench } from "@lucide/vue";
import IssueComments from "./IssueComments.vue";
import IssuePopup from "./IssuePopup.vue";
import { issuePopupRoute } from "../lib/boosterai";
import IssueOrchestra from "./IssueOrchestra.vue";
import IssuePoints from "./IssuePoints.vue";
import IssueTimeRemaining from "./IssueTimeRemaining.vue";
import IssueTimeEstimate from "./IssueTimeEstimate.vue";
import IssueWorkActivity from "./IssueWorkActivity.vue";
import IssueCheckStatus from "./IssueCheckStatus.vue";
import type { IssueCheck } from "../lib/lane-freshness";
import IssueImplementationTime from "./IssueImplementationTime.vue";
import { useLanguage } from "../lib/i18n";
import { backlogAgeLabel, closedRowTime, closedTimeLabel, compactAgeLabel } from "../lib/time";
import { useIssueClock } from "../composables/useIssueClock";
import { useIssueRelations } from "../composables/useIssueRelations";
import { useRepositoryDisplayName } from "../composables/useRepositoryDisplayName";
import { repositoryColor, repositoryTextColor } from "../lib/repository-color";
import { issueType, issueTypeLabel, type IssueType } from "../lib/issue-type";
import { column, hidesWorkLabel, priority, type Issue, type IssueComment, type Rules } from "../lib/model";
import { useWorkTime } from "../composables/useWorkTime";
import { useTimeProgress } from "../composables/useTimeProgress";
import type { IssueRelations } from "../lib/issue-relations";
import type { ActivityMarker } from "../lib/activity";
import { issueOrchestras, orchestraName } from "../lib/orchestras";
const { t, locale } = useLanguage();

/**
 * One compact list row per issue (#127): the card's markers and time label without its details.
 * Activating a row opens the full IssueCard in the shared modal popup on all viewports (#488).
 * Narrow viewports and short touch viewports use the compact phone row summary layout (#236).
 */
const props = defineProps<{
  issue: Issue;
  rules: Rules;
  repository: string;
  showRepository?: boolean;
  assignedColor?: string;
  /** Shown under its orchestra's own heading (#541), which already names it. */
  hideOrchestra?: boolean;
  demo?: boolean;
  celebrate?: boolean;
  recentMove?: ActivityMarker;
  newComments?: number;
  timedOut?: boolean;
  /** Outdated data awaiting a check against GitHub, so time and timeouts are not judged (#553). */
  check?: IssueCheck;
  timeoutOverrunPercent?: number;
  timeoutEstimateMs?: number;
  loadRelations?: (issue: Issue) => Promise<IssueRelations | null>;
  relationsRevision?: number;
  commentsSession?: number;
  navigationRevision?: number;
  /** Set to a request revision to open the popup, e.g. from the event history (#490). */
  openRevision?: number;
  loadComments?: (issue: Issue) => Promise<IssueComment[]>;
}>();
const emit = defineEmits<{ read: [] }>();
const repositoryLabel = useRepositoryDisplayName(() => props.repository);
/** Demo issues exist only in this page, so they never open in a BoosterAI window (#531). */
const popupRoute = computed(() => props.demo || !props.repository ? null : issuePopupRoute(props.repository, props.issue.number));
const repositoryStyle = computed(() => {
  if (!props.repository) return undefined;
  const color = props.assignedColor || repositoryColor(props.repository);
  return { "--repository-color": color, "--repository-on-color": repositoryTextColor(color) };
});
const row = ref<HTMLElement>();
const visible = ref(false);
const toggle = ref<HTMLButtonElement>();
const expanded = ref(false);
const phoneViewport = typeof window === "undefined" ? null : window.matchMedia(
  "(max-width: 650px), (pointer: coarse) and (max-width: 950px) and (max-height: 500px)",
);
const isPhone = ref(phoneViewport?.matches ?? false);
const panelId = "issue-row-card-" + useId();
const titleTextId = "issue-row-title-" + useId();
let returnFocusEl: HTMLElement | null = null;
function syncViewport() {
  isPhone.value = phoneViewport?.matches ?? false;
}
function setExpanded(value: boolean, refocus = false, trigger?: HTMLElement | null) {
  if (value) {
    returnFocusEl = trigger ?? toggle.value ?? null;
    expanded.value = true;
    emit("read");
    return;
  }
  expanded.value = false;
  if (refocus) {
    const target = returnFocusEl?.isConnected ? returnFocusEl : toggle.value;
    void nextTick(() => target?.focus({ preventScroll: true }));
  }
  returnFocusEl = null;
}
watch(() => props.navigationRevision, () => {
  if (expanded.value) setExpanded(false);
});
watch(() => props.openRevision, revision => { if (revision) setExpanded(true); });
/** Pointer taps anywhere on the row's non-interactive areas open the popup; links, buttons and text selections do not. */
function rowClick(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0) return;
  const target = event.target;
  if (!(target instanceof Element) || target.closest('a, button, input, select, textarea, summary, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"]), .row-popup-backdrop')) return;
  if (window.getSelection()?.toString()) return;
  setExpanded(true);
}
let observer: IntersectionObserver | undefined;
const labelsContainer = ref<HTMLElement>();
const labelsWidth = ref(0);
let labelsObserver: ResizeObserver | undefined;
onMounted(() => {
  if (props.openRevision) setExpanded(true);
  syncViewport();
  phoneViewport?.addEventListener("change", syncViewport);
  if (labelsContainer.value) {
    // ResizeObserver delivers the initial size after layout. Reading clientWidth for every
    // freshly mounted row interleaves DOM writes and forced layouts on large boards (#360).
    if (typeof ResizeObserver !== "undefined") {
      labelsObserver = new ResizeObserver(([entry]) => {
        if (entry) labelsWidth.value = Math.round(entry.contentRect.width);
      });
      labelsObserver.observe(labelsContainer.value);
    } else {
      labelsWidth.value = Math.round(labelsContainer.value.clientWidth);
    }
  }
  if (!("IntersectionObserver" in window)) { visible.value = true; return; }
  observer = new IntersectionObserver(([entry]) => { visible.value = Boolean(entry?.isIntersecting); });
  if (row.value) observer.observe(row.value);
});
onBeforeUnmount(() => {
  labelsObserver?.disconnect();
  phoneViewport?.removeEventListener("change", syncViewport);
  observer?.disconnect();
});
const col = computed(() => column(props.issue, props.rules));
const now = useIssueClock(() => props.issue, () => col.value, () => visible.value, () => props.rules);
const work = useWorkTime(() => props.issue, () => props.rules, now);
// Background fill: elapsed share of the timeout threshold while In progress (#493).
const timeProgress = useTimeProgress({
  get issue() { return props.issue; }, get repository() { return props.repository; }, get inProgress() { return col.value === "progress" && !props.check; },
  get active() { return visible.value; }, get overrunPercent() { return props.timeoutOverrunPercent; }, get timedOut() { return props.timedOut; },
});
const surfaceStyle = computed(() => [repositoryStyle.value, timeProgress.style.value]);
const rank = computed(() => priority(props.issue, props.rules));
// Same type icon as the card, and the label it stands for is not repeated as a chip (#197, #199).
const typeIcons = { bug: Bug, security: ShieldAlert, feature: Star, docs: FileText, question: CircleQuestionMark, help: HandHelping, chore: Wrench };
const type = computed<IssueType | null>(() => issueType(props.issue.labels));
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
  const p = parentIssue.value;
  if (!p) return undefined;
  const base = t("Underärende till {parent} · {title}", { parent: (p.repository.toLowerCase() === props.repository.toLowerCase() ? "" : p.repository) + "#" + p.number, title: p.title });
  if (!p.type) return base;
  const name = {
    bug: t("Bugg"), security: t("Säkerhet"), feature: t("Funktion"), docs: t("Dokumentation"),
    question: t("Fråga"), help: t("Hjälp sökes"), chore: t("Underhåll"),
  }[p.type];
  return base + " · " + t("Typ: {type}", { type: name });
});
let labelCanvas: HTMLCanvasElement | null = null;
function measureLabelWidth(text: string): number {
  if (typeof document === "undefined") return Math.min(224, text.length * 6 + 25);
  if (!labelCanvas) {
    labelCanvas = document.createElement("canvas");
  }
  const ctx = labelCanvas.getContext("2d");
  const textWidth = ctx
    ? (() => {
        ctx.font = '650 10px "DM Sans", system-ui, sans-serif';
        return ctx.measureText(text).width;
      })()
    : text.length * 5.8;
  return Math.min(Math.ceil(textWidth + 25), 224);
}
// #540: the owning orchestra has its own slot, so its label is not repeated as a chip.
const orchestras = computed(() => {
  const names = issueOrchestras(props.issue);
  return props.hideOrchestra && names.length === 1 ? [] : names;
});
const allLabels = computed(() =>
  props.issue.labels.filter(
    (l) =>
      !/^priority\s*:/i.test(l.name) &&
      !orchestraName(l.name) &&
      l !== typeLabel.value &&
      !hidesWorkLabel(col.value, l.name, props.rules)
  )
);
const partitionedLabels = computed(() => {
  const list = allLabels.value;
  if (!list.length) return { visible: [], hidden: [] };
  if (list.length === 1) return { visible: list, hidden: [] };

  const avail = labelsWidth.value;
  if (!avail) {
    const limit = 2;
    return {
      visible: list.slice(0, limit),
      hidden: list.slice(limit),
    };
  }

  const GAP = 5;
  let totalAll = 0;
  for (let i = 0; i < list.length; i++) {
    totalAll += measureLabelWidth(list[i]!.name) + (i > 0 ? GAP : 0);
  }
  if (totalAll <= avail) {
    return { visible: list, hidden: [] };
  }

  const MORE_WIDTH = 28;
  let used = 0;
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const remainingCount = list.length - (count + 1);
    const moreWidth = remainingCount > 0 ? MORE_WIDTH + GAP : 0;
    const w = measureLabelWidth(list[i]!.name);
    const needed = (count > 0 ? GAP : 0) + w;
    if (used + needed + moreWidth <= avail) {
      used += needed;
      count++;
    } else {
      break;
    }
  }

  // Preserve the +N control when even a readable first label cannot share the line.
  if (count === 0 && avail >= MORE_WIDTH + GAP + 40) count = 1;

  return {
    visible: list.slice(0, count),
    hidden: list.slice(count),
  };
});
const visibleLabels = computed(() => partitionedLabels.value.visible);
const hiddenLabels = computed(() => partitionedLabels.value.hidden);
const hiddenLabelsTitle = computed(() => hiddenLabels.value.map((l) => l.name).join(", "));
const hiddenLabelsAria = computed(() =>
  t("{count} fler labels: {names}", {
    count: hiddenLabels.value.length,
    names: hiddenLabelsTitle.value,
  })
);
// #502: the closed section already says "Closed", so the row shows only the time; the full label stays in the accessible name.
const closedTime = computed(() => closedRowTime(props.issue.closed_at ?? "", now.value, locale.value));
const pending = computed(() => col.value === "closed" && !!props.issue.pendingClosure);
const status = computed(() => pending.value ? t("Verifieras") : col.value === "closed" ? t("Stängda") : col.value === "progress" ? t("Pågående") : "Backlog");
const timeout = computed(() => props.timedOut && col.value === "progress");
// #516: a minus-free compact age; the accessible name and title say it is when the issue was created.
const backlogAge = computed(() => compactAgeLabel(props.issue.created_at, now.value));
const backlogAgeName = computed(() => backlogAgeLabel(props.issue.created_at, now.value, locale.value));
const backlogAgeTitle = computed(() => t("Skapad {time}", { time: new Date(props.issue.created_at).toLocaleString(locale.value, { dateStyle: "full", timeStyle: "long" }) }));
const { progress, isSubtask, parent: parentIssue } = useIssueRelations(
  () => props.issue,
  () => visible.value,
  () => props.loadRelations,
  () => props.commentsSession,
  () => props.relationsRevision,
  () => props.demo,
);
</script>
<template>
  <li
    ref="row"
    class="issue-row"
    tabindex="-1"
    :data-repository="repository"
    :style="surfaceStyle"
    @click="rowClick"
    :class="[col, { expanded, 'just-closed': celebrate && col === 'closed', 'unread-move': recentMove === true, 'unread-created': recentMove === 'created', 'issue-timeout': timeout, 'issue-unchecked': check && col === 'progress', 'time-progress': timeProgress.fraction.value !== null, 'pending-closure': pending }]"
  >
    <span v-if="check === 'checking' && col === 'progress' && visible" class="check-sweep" aria-hidden="true" />
    <span class="row-heading">
    <span class="row-id"
      ><span v-if="type" class="type-circle" :class="'type-' + type" :title="typeTitle" role="img" :aria-label="typeTitle"
        ><component :is="typeIcons[type]" :size="10" aria-hidden="true" /><CircleCheck v-if="col === 'closed'" class="type-closed" :size="8" aria-hidden="true"
      /></span
      ><span v-else class="type-slot" aria-hidden="true" /><a
      :href="demo ? undefined : issue.html_url"
      :aria-disabled="demo || undefined"
      target="_blank"
      rel="noopener noreferrer"
      class="issue-number row-number"
      :class="{ 'row-number-long': issue.number >= 100000 }"
      :aria-label="t('Öppna #{number} på GitHub', { number: issue.number })"
      :title="t('Öppna #{number} på GitHub', { number: issue.number })"
      @click="emit('read')" @auxclick="emit('read')"
      ><span class="sr-only">#</span>{{ issue.number }}</a>
    </span>
    <button
      ref="toggle"
      type="button"
      class="row-title"
      :aria-expanded="expanded"
      :aria-controls="expanded ? panelId : undefined"
      aria-haspopup="dialog"
      :title="issue.title"
      @click="setExpanded(!expanded)"
      ><IssueWorkActivity v-if="!check" :issue="issue" :rules="rules" :now="now" compact /><span :id="titleTextId" class="row-title-text">{{ issue.title }}</span
    ></button>
    </span>
    <span class="row-points"><IssuePoints :issue="issue" :repository="repository" :in-progress="col === 'progress'" :active="visible" /></span>
    <!-- #517: the list's status heading already names Backlog/In progress/Closed, so only the informative
         pending state keeps a visible chip; screen readers still hear the status on every layout. -->
    <span v-if="!pending" class="row-status-name sr-only">{{ status }}</span>
    <span v-if="isPhone" class="row-mobile-summary">
      <span v-if="col !== 'closed'" class="row-mobile-priority" :class="['high', 'medium', 'low'][rank]" role="img"
        :aria-label="t('Prioritet: ') + [t('hög'), 'medium', t('låg')][rank]" :title="t('Prioritet: ') + [t('hög'), 'medium', t('låg')][rank]">
        <component :is="[ArrowUp, Minus, ArrowDown][rank]" :size="12" aria-hidden="true" />
      </span>
      <span v-if="showRepository" class="row-mobile-repository-slot"><span class="row-repository" :title="repository"><ProjectIcon :repository="repository" /><span class="row-repository-name" aria-hidden="true">{{ repositoryLabel }}</span><span class="sr-only">{{ repository }}</span></span></span>
      <!-- A moved row's highlighted border already shows the move on phones; screen readers still hear it (#275). -->
      <span v-if="recentMove === true" class="row-mobile-move-note sr-only">{{ t('Flyttad till {column}', { column: status }) }}</span>
      <button v-if="recentMove === 'created'" type="button" class="row-mobile-activity row-movement-marker" @click="emit('read')"
        :aria-label="t('Nyligen skapat i Backlog. Markera som läst')" :title="t('Skapat i Backlog')">
        <Plus :size="12" aria-hidden="true" />
      </button>
      <!-- #429: phones show unread comments on the row's comment control itself; no separate marker. -->
      <span v-if="progress" class="row-mobile-relation row-parent-badge"
        :title="t('{completed} av {total} underärenden stängda', { completed: progress.completed, total: progress.total })"
        :aria-label="t('{completed} av {total} underärenden stängda', { completed: progress.completed, total: progress.total })" role="img">
        <ListTree :size="12" aria-hidden="true" /><span>{{ progress.completed }}/{{ progress.total }}</span>
      </span>
      <span v-else-if="isSubtask && parentIssue" class="row-mobile-relation row-subtask-badge"
        :title="parentTitle"
        :aria-label="parentTitle" role="img">
        <CornerDownRight :size="12" aria-hidden="true" /><component :is="typeIcons[parentIssue.type]" v-if="parentIssue.type" class="parent-type" :class="'parent-type-' + parentIssue.type" :size="12" aria-hidden="true" /><span aria-hidden="true">#{{ parentIssue.number }}</span>
      </span>
    </span>
    <span v-else class="row-meta">
      <span class="row-slot row-slot-priority"><span v-if="col !== 'closed'" class="priority" :class="['high', 'medium', 'low'][rank]" :title="t('Prioritet: ') + [t('hög'), 'medium', t('låg')][rank]"
        ><component :is="[ArrowUp, Minus, ArrowDown][rank]" :size="12" aria-hidden="true" />{{ [t("Hög"), "Medium", t("Låg")][rank] }}</span
      ></span>
      <span v-if="showRepository" class="row-slot row-slot-repository row-meta-repository"><span class="row-repository" :title="repository"><ProjectIcon :repository="repository" /><span class="row-repository-name" aria-hidden="true">{{ repositoryLabel }}</span><span class="sr-only">{{ repository }}</span></span></span>
      <span class="row-slot row-slot-orchestra"><IssueOrchestra v-if="orchestras.length" :names="orchestras" /></span>
      <span class="row-status-group"><span v-if="pending" class="row-slot row-slot-status"><span class="row-status" :class="[col, { pending }]">{{ status }}</span></span><span class="row-slot row-slot-timeout"><span v-if="timeout && work.label.value" class="row-timeout"
        :title="t('Pågående i {duration}, över estimatet {estimate} plus {percent} %.', { duration: work.label.value, estimate: estimateLabel(timeoutEstimateMs ?? 0), percent: timeoutOverrunPercent ?? 25 })"
        >{{ t("Timeout") }}</span></span></span>
      <span v-if="isSubtask && parentIssue" class="row-marker row-subtask-badge"
        :title="parentTitle"
      >
        <CornerDownRight :size="12" aria-hidden="true" />
        <component :is="typeIcons[parentIssue.type]" v-if="parentIssue.type" class="parent-type" :class="'parent-type-' + parentIssue.type" :size="12" aria-hidden="true" />
        <span class="row-subtask-text">{{ t("Subtask") }}</span>
      </span>
      <span v-if="progress" class="row-marker row-parent-badge"
        :title="t('{completed} av {total} underärenden stängda', { completed: progress.completed, total: progress.total })"
        :aria-label="t('{completed} av {total} underärenden stängda', { completed: progress.completed, total: progress.total })"
      >
        <ListTree :size="12" aria-hidden="true" />
        <span>{{ progress.completed }}/{{ progress.total }}</span>
        <span class="row-parent-label">{{ t("klara") }}</span>
      </span>
      <span ref="labelsContainer" class="row-labels"><span v-for="label in visibleLabels" :key="label.name" class="label" :title="label.name"
        ><i :style="{ background: '#' + label.color }" /><span class="label-text">{{ label.name }}</span></span
      ><button v-if="hiddenLabels.length > 0" type="button" class="label label-more" :title="hiddenLabelsTitle" :aria-label="hiddenLabelsAria" @click.stop="setExpanded(true, false, $event.currentTarget as HTMLElement)"
        >+{{ hiddenLabels.length }}</button></span>
      <span class="row-activity"><span class="row-slot row-slot-movement"><button v-if="recentMove" type="button" class="row-marker row-movement-marker" @click="emit('read')"
        :aria-label="recentMove === 'created' ? t('Nyligen skapat i Backlog. Markera som läst') : t('Nyligen flyttad. Markera som läst')"
        :title="recentMove === 'created' ? t('Skapat i Backlog') : t('Flyttad till {column}', { column: status })"
        >{{ recentMove === "created" ? t("Ny") : t("Flyttad") }} <span aria-hidden="true">✓</span></button></span><span class="row-slot row-slot-comment"><button v-if="newComments && newComments > 0" type="button" class="row-marker row-comment-marker" @click="emit('read')"
        :aria-label="newComments === 1 ? t('1 ny kommentar. Markera som läst') : t('{count} nya kommentarer. Markera som läst', { count: newComments })"
        :title="newComments === 1 ? t('1 ny kommentar. Markera som läst') : t('{count} nya kommentarer. Markera som läst', { count: newComments })"
        ><MessageCircle :size="12" aria-hidden="true" class="comment-icon-animated" /> +{{ newComments }} <span aria-hidden="true">✓</span></button></span></span>
    </span>
    <div class="row-comments" @click.stop>
      <IssueComments :show-new-badge="false" compact-count :described-by="titleTextId" :issue="issue" :count="Math.max(0, Math.floor(issue.comments ?? 0))" :new-comments="newComments" :load-comments="loadComments" :session="commentsSession" :demo="demo" @read="emit('read')" />
    </div>
    <span class="row-times">
    <span class="row-time">
      <time v-if="col === 'backlog' && Number.isFinite(Date.parse(issue.created_at))" class="backlog-age"
        :datetime="issue.created_at" :title="backlogAgeTitle"
        ><span aria-hidden="true">{{ backlogAge }}</span><span class="sr-only">{{ backlogAgeName }}</span></time
      ><span v-else-if="col === 'backlog'" class="backlog-age">{{ t("Okänd ålder") }}</span
      ><IssueCheckStatus v-else-if="col === 'progress' && check" :state="check"
      /><span v-else-if="col === 'progress' && work.waiting.value" class="integration-wait" :title="work.waitingTitle.value"
        ><GitMerge :size="12" aria-hidden="true" /><span class="row-elapsed-label" aria-hidden="true">{{ t("Väntar") }}</span><span class="sr-only">{{ t("Väntar på integration") }}</span></span
      ><span v-else-if="col === 'progress'" class="timer" :title="work.timerTitle.value"
        ><Clock3 :size="12" aria-hidden="true" /><span v-if="work.compactLabel.value && work.compactLabel.value !== work.label.value" class="row-elapsed-label"
          ><span aria-hidden="true"><span class="row-elapsed-full">{{ work.label.value }}</span><span class="row-elapsed-compact">{{ work.compactLabel.value }}</span></span
          ><span class="sr-only">{{ work.label.value }}</span></span
        ><span v-else-if="work.label.value" class="row-elapsed-label">{{ work.label.value }}</span
        ><span v-else class="row-elapsed-label row-start-unknown"
          ><span aria-hidden="true"><span class="row-elapsed-full">{{ t("Starttid okänd") }}</span><span class="row-elapsed-compact">{{ t("Okänd") }}</span></span
          ><span class="sr-only">{{ t("Starttid okänd") }}</span></span></span
      ><span v-else-if="pending" class="pending-closure-badge" :title="t('Väntar på att GitHub bekräftar att issuet är stängt')"
        ><Hourglass :size="12" aria-hidden="true" /><span class="pending-closure-text">{{ t("Verifieras") }}</span></span
      ><time v-else-if="issue.closed_at" class="closed-date" :datetime="issue.closed_at"
        :title="new Date(issue.closed_at).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'long' })"
        ><span class="closed-date-text" aria-hidden="true"><span v-if="closedTime.compact" class="closed-relative">{{ closedTime.date }}</span><span v-if="closedTime.compact" class="closed-relative-compact">{{ closedTime.compact }}</span><template v-else>{{ closedTime.date }}</template><span v-if="closedTime.time" class="closed-clock">{{ closedTime.separator }}{{ closedTime.time }}</span></span
        ><span class="sr-only">{{ closedTimeLabel(issue.closed_at, now, locale) }}</span></time
      >
    </span>
    <span class="row-outcome">
      <template v-if="col === 'closed'"><IssueImplementationTime v-if="!pending" :issue="issue" :repository="repository" /></template>
      <IssueTimeRemaining v-else-if="col === 'progress' && !check" :issue="issue" :repository="repository" :active="visible" />
      <IssueTimeEstimate v-else-if="col === 'backlog'" :issue="issue" :repository="repository" :active="visible" />
    </span>
    </span>
    <IssuePopup :open="expanded" :panel-id="panelId" :title="issue.title" :route="popupRoute" @close="setExpanded(false, $event)">
      <slot />
    </IssuePopup>
  </li>
</template>

<style scoped>
.row-heading, .row-times { display: contents; }
.row-time { flex-wrap: nowrap; overflow: hidden; }
.row-time > * { flex-shrink: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* #504: recent closures keep "1h 0 min sedan" where the time column fits it; phones show the compact form. */
.closed-relative-compact { display: none; }
.row-elapsed-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* #506: elapsed days drop their minutes on phones ("2d 3h"); wider layouts keep "2d 3h 4m".
   #507: an unknown start shows "Okänd" on phones; the accessible name keeps "Starttid okänd". */
.row-elapsed-compact { display: none; }
/* #429: the comment total is always visible, in a fixed slot at the end of line 2 (never behind the expansion). */
.row-comments { display: flex; align-items: center; justify-self: start; width: 3.5rem; min-width: 0; }
.row-comments :deep(.comment-count) { position: relative; max-width: 100%; min-height: var(--space-4); min-width: 0; gap: var(--space-1); padding: 0 var(--space-1); font-size: 10px; line-height: 1.4; }
/* Coarse pointers get a 44px hit area from a pseudo-element, so the row never grows. */
@media (pointer: coarse) {
  .row-comments :deep(.comment-count) { min-height: var(--space-4); min-width: 0; justify-content: flex-start; }
  .row-comments :deep(.comment-count)::after { content: ""; position: absolute; left: 50%; top: 50%; width: max(100%, 44px); height: 44px; transform: translate(-50%, -50%); }
}
.row-comments :deep(.comment-count-value) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-mobile-summary { display: none; }
.row-points { display: flex; align-items: center; min-width: 0; }
.row-outcome { display: flex; align-items: center; justify-content: flex-start; min-width: 0; overflow: hidden; }
/* The fixed desktop time column truncates with its tooltip; phones size the outcome to its text instead. */
.row-outcome > * { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (min-width: 951px) {
  .row-outcome :deep(.issue-time-estimate),
  .row-outcome :deep(.implementation-time),
  .row-outcome :deep(.issue-time-remaining-label) {
    font-size: 10px; font-family: inherit; font-weight: inherit; font-style: normal; line-height: inherit;
  }
}
/* #426, #435: one two-line row everywhere above phone width. The id badge is a square spanning
   both lines at the far left (type icon above the number). Beside it the times stack: start/age or
   closed date on line 1, estimate/remaining/actual time on line 2. The title owns the rest of
   line 1; line 2 continues with SP in a fixed slot, then status, priority, labels, markers and the
   comment total. */
.issue-row {
  /* The square is exactly the two 18px + 16px lines tall and fits 99999 (123456 tightened) at 10px;
     times fit "Stängd 30 nov. 22:04" (#502: closed rows show "30 Sept, 22:04" without the prefix); SP fits "≈ 21 SP". */
  --row-badge: 2.125rem; --row-times: 5.75rem; --row-points: 3rem;
  grid-template-columns: var(--row-badge) var(--row-times) var(--row-points) minmax(0, 1fr) auto;
  grid-template-areas: "id time title title title" "id outcome points meta comments";
  align-items: center; gap: 0 var(--space-2); padding: var(--space-1) var(--space-2);
}
.row-id { grid-area: id; }
.row-title { grid-area: title; }
.row-points { grid-area: points; }
.row-time { grid-area: time; justify-self: stretch; justify-content: flex-start; text-align: left; }
.row-outcome { grid-area: outcome; }
.row-meta { grid-area: meta; }
.row-comments { grid-area: comments; }
.row-meta :deep(.row-repository), .row-meta :deep(.label), .row-meta :deep(.priority), .row-meta :deep(.row-status),
.row-meta :deep(.row-timeout), .row-meta :deep(.row-marker) { padding-block: 0; }
/* Narrow lists (many swimlanes, rail tablets): the square spans lines 1–2, SP opens line 2 and the
   times move to their own third line, left-aligned with the title. */
@container issue-list (max-width: 600px) {
  .issue-row { grid-template-columns: var(--row-badge) var(--row-points) minmax(0, 1fr) 3.5rem; grid-template-areas: "id title title title" "id points meta comments" ". times times times"; }
  .row-times { grid-area: times; display: flex; align-items: center; gap: var(--space-3); min-width: 0; overflow: hidden; }
  .row-time { flex: 0 1 auto; }
  .row-outcome { flex: 0 1 auto; }
}
@media (max-width: 650px), (pointer: coarse) and (max-width: 950px) and (max-height: 500px) {
  .issue-row {
    --row-badge: 2.5rem; --row-points: 2.75rem;
    /* The time track sizes to its text (capped by .row-time's max-width) so short times leave line 2's
       metadata the room the square takes. */
    grid-template-columns: var(--row-badge) var(--row-points) minmax(0, 1fr) auto auto 2.75rem;
    grid-template-areas: "id title title title title title" "id points meta time outcome comments";
    gap: 2px 6px; min-height: 56px; padding: 6px 8px;
  }
  /* #435: phone layouts wider than 480px (landscape phones) also get the square over both lines;
     the title fills line 1 beside it and SP opens line 2 in a fixed slot under the title's start. */
  .row-times { display: contents; overflow: visible; }
  .row-comments { width: 2.75rem; }
  .row-comments :deep(.comment-count) { padding: 0; gap: 2px; }
  .row-points { justify-self: start; max-width: 100%; }
  .row-outcome { grid-area: outcome; justify-content: flex-end; overflow: visible; }
  .row-outcome > * { max-width: none; overflow: visible; }
  .row-title-text { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; -webkit-line-clamp: unset; }
  .row-mobile-summary { grid-area: meta; display: flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; min-height: 24px; overflow: hidden; }
  .row-mobile-summary > * { flex: 0 0 auto; }
  .row-mobile-summary > .row-mobile-priority { order: 2; }
  .row-mobile-summary > .row-mobile-activity { order: 6; }
  .row-mobile-summary > .row-mobile-relation { order: 4; }
  .row-mobile-summary > .row-mobile-repository-slot { display: flex; align-items: center; order: 5; flex: 1 1 0; min-width: 0; max-width: 9rem; }
  .row-mobile-repository-slot > .row-repository { width: fit-content; max-width: 100%; padding: 1px 4px; font-size: 10px; }
  .row-mobile-relation { display: inline-flex; align-items: center; justify-content: center; gap: 2px; flex: 0 0 auto; min-width: 22px; height: 20px; padding: 0 3px; font-size: 10px; line-height: 1; white-space: nowrap; }
  .row-mobile-priority { display: inline-flex; }
  .row-mobile-priority.high { color: var(--accent-red, #b42332); }
  .row-mobile-activity { display: inline-flex; align-items: center; justify-content: center; gap: 2px; min-width: 24px; height: 24px; padding: 0 3px; border: 0; border-radius: 4px; background: var(--marker-move-bg); color: var(--marker-move-text); font-size: 10px; cursor: pointer; }
  .row-mobile-activity:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
  .row-time { grid-area: time; justify-self: end; justify-content: flex-end; flex-wrap: nowrap; max-width: 4.5rem; overflow: hidden; font-size: 10px; }
  .row-time > .timer, .row-time > .integration-wait { flex: 1 1 auto; min-width: 0; }
  /* #504: "1h 0 min sedan" (73–77px) overflows the 72px phone slot; "1h 0m" fits down to the 44px one. */
  .closed-relative { display: none; }
  .closed-relative-compact { display: inline; }
  /* #553: nothing is estimated until the check is done, so its status may use that room too. */
  .row-time:has(> .check-status) { grid-column: time-start / outcome-end; max-width: none; }
  .row-elapsed-full { display: none; }
  .row-elapsed-compact { display: inline; }
}
/* #435: portrait phones (≤480px) keep the one-line badge before the title. Beside a square, Joined
   rows with a long closed time and actual time leave line 2 no room for the repository chip
   (14px of 21px at 390px, none at 320px). */
@media (max-width: 480px) {
  .issue-row {
    grid-template-columns: 3.2rem minmax(0, 1fr) minmax(0, 4.5rem) auto 2.75rem;
    grid-template-areas: "heading heading heading heading heading" "points meta time outcome comments";
  }
  .row-heading { grid-area: heading; display: flex; align-items: center; gap: 6px; min-width: 0; }
  .row-heading > .row-id { flex-shrink: 0; }
  .row-heading > .row-title { flex: 1; }
}
@media (max-width: 360px), (pointer: coarse) and (max-width: 360px) {
  /* #429, #436: a 2.25rem SP slot and 4px column gaps keep room for priority and the repository icon
     beside the comment slot. */
  .issue-row { grid-template-columns: 2.25rem minmax(0, 1fr) minmax(0, 2.75rem) auto 2.75rem; column-gap: var(--space-1); }
  .row-mobile-summary { gap: 1px; }
  .row-mobile-summary > .row-mobile-repository-slot { flex: 0 0 auto; min-width: 0; }
  .row-mobile-repository-slot > .row-repository { padding: 1px; }
  .row-mobile-summary .row-repository-name { display: none; }
  .row-points :deep(.issue-points) { padding: 1px; }
  .row-mobile-priority svg { width: 9px; height: 9px; }
  .row-mobile-activity { padding: 0; }
  .row-time { max-width: 2.75rem; }
  /* #502: the 44px time slot fits the closing day; the clock stays in the title and accessible name. */
  .closed-clock { display: none; }
  /* Narrow phones keep the icon badge; the full status stays in screen-reader text and the card (#392). */
  .integration-wait .row-elapsed-label { display: none; }
  /* #506: the clock icon and its gap leave "1h 10m" 28 of its 31px in the 44px slot; the amber timer keeps it apart from the estimate. */
  .row-time > .timer > svg { display: none; }
  /* Narrow phones let the actual/forecast text keep its width rather than clipping it in a fixed 5rem slot. */
  .row-outcome { width: auto; max-width: none; overflow: visible; font-size: 10px; }
  .row-outcome .issue-time-estimate,
  .row-outcome :deep(.issue-time-remaining-label) { font-size: 10px; }
}
</style>
