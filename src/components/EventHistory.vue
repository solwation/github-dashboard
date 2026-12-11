<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { AlertTriangle, CircleAlert, Info, RefreshCw, X } from "@lucide/vue";
import { useLanguage } from "../lib/i18n";
import { classifyEvent, EVENT_CATEGORIES, eventFiltersActive, eventIssue, eventRepositories, filterEvents, noEventFilters, type AppEvent, type EventCategory, type EventKind, type EventSeverity } from "../lib/event-history";
const props = defineProps<{ open: boolean; events: AppEvent[]; errors: { repository: string; message: string }[]; showErrors: boolean }>();
const emit = defineEmits<{ close: []; seen: [ids: number[]]; retry: [repository: string]; openIssue: [repository: string, number: number] }>();
const { t, locale } = useLanguage();
const dialog = ref<HTMLDialogElement>();
const displayed = ref<AppEvent[]>([]);
let returnFocus: HTMLElement | null = null;
// Filters are transient: they reset whenever the dialog opens and are never stored (#490).
const filters = ref(noEventFilters());
watch(() => props.open, async open => {
  if (open) {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // A stable snapshot makes new arrivals visible in the header badge without marking them read.
    displayed.value = [...props.events].reverse();
    filters.value = noEventFilters();
    emit("seen", displayed.value.map(item => item.id));
  }
  await nextTick();
  if (open && !dialog.value?.open) dialog.value?.showModal();
  else if (!open && dialog.value?.open) {
    dialog.value.close();
    displayed.value = [];
    if (returnFocus?.isConnected) returnFocus.focus();
  }
});
function trapTab(event: KeyboardEvent) {
  const buttons = [...(dialog.value?.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled)") ?? [])].filter(button => button.getClientRects().length);
  const first = buttons[0], last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
function showLatest() {
  displayed.value = [...props.events].reverse();
  emit("seen", displayed.value.map(item => item.id));
}
const shown = computed(() => filterEvents(displayed.value, filters.value));
const filtering = computed(() => eventFiltersActive(filters.value));
const categoriesPresent = computed(() => EVENT_CATEGORIES.filter(category => displayed.value.some(item => classifyEvent(item).category === category)));
const repositoriesPresent = computed(() => [...new Set(displayed.value.flatMap(eventRepositories))].sort((a, b) => a.localeCompare(b)));
const categoryText = (category: EventCategory) => t(({ status: "Statusändring", sync: "Synk & anslutning", recovery: "Återhämtning", update: "Uppdatering", cache: "Cache", notification: "Notiser", timer: "Tidräknare", other: "Övrigt" } as const)[category]);
const kindText = (kind: EventKind) => ({ started: "Startad", integration: "Klar för integration", closed: "Stängd", reopened: "Återöppnad", returned: "Tillbaka till backlog", changed: "Ändrad" } as Record<string, string>)[kind];
function eventLabel(item: AppEvent) {
  const { category, kind } = classifyEvent(item);
  const sub = kindText(kind);
  return categoryText(category) + (category === "status" && sub ? ": " + t(sub) : "");
}
function clearFilters() { filters.value = noEventFilters(); }
const severityText = (severity: string) => t(severity === "error" ? "Fel" : severity === "warning" ? "Varning" : "Information");
</script>

<template>
  <dialog ref="dialog" class="event-history-dialog" aria-labelledby="event-history-title" @cancel.prevent="emit('close')" @keydown.tab="trapTab">
    <header class="event-history-heading">
      <h2 id="event-history-title">{{ t("Händelsehistorik") }}</h2>
      <button type="button" class="icon-button" autofocus :aria-label="t('Stäng händelsehistorik')" :title="t('Stäng händelsehistorik')" @click="emit('close')"><X :size="20" aria-hidden="true" /></button>
    </header>
    <section v-if="showErrors && errors.length" class="event-current-errors" :aria-label="t('Aktuella projektfel')">
      <h3>{{ t("Aktuella projektfel") }}</h3>
      <ul>
        <li v-for="item in errors" :key="item.repository" class="event-current-error">
          <strong>{{ item.repository }}</strong><p>{{ item.message }}</p>
          <button type="button" class="button small" @click="emit('retry', item.repository)"><RefreshCw :size="16" aria-hidden="true" />{{ t("Försök igen") }}</button>
        </li>
      </ul>
      <p>{{ t("Tidigare data visas om de finns.") }}</p>
    </section>
    <p class="event-history-description">{{ t("De senaste 100 händelserna. Nya händelser markeras som lästa när du visar dem.") }}</p>
    <button v-if="events.some(item => !displayed.some(shown => shown.id === item.id))" type="button" class="button event-show-latest" @click="showLatest">{{ t("Visa nya händelser") }}</button>
    <p v-if="!displayed.length">{{ t("Inga händelser ännu.") }}</p>
    <form v-else class="event-filters" role="search" :aria-label="t('Filtrera händelser')" @submit.prevent @reset.prevent="clearFilters">
      <label>{{ t("Allvarlighet") }}
        <select v-model="filters.severity">
          <option value="">{{ t("Alla") }}</option>
          <option v-for="severity in (['info', 'warning', 'error'] as EventSeverity[])" :key="severity" :value="severity">{{ severityText(severity) }}</option>
        </select>
      </label>
      <label>{{ t("Kategori") }}
        <select v-model="filters.category">
          <option value="">{{ t("Alla") }}</option>
          <option v-for="category in categoriesPresent" :key="category" :value="category">{{ categoryText(category) }}</option>
        </select>
      </label>
      <label v-if="repositoriesPresent.length">{{ t("Projekt") }}
        <select v-model="filters.repository">
          <option value="">{{ t("Alla") }}</option>
          <option v-for="repository in repositoriesPresent" :key="repository" :value="repository">{{ repository }}</option>
        </select>
      </label>
      <label class="event-filter-text">{{ t("Sök i meddelanden") }}
        <input v-model="filters.text" type="search" autocomplete="off" />
      </label>
      <div class="event-filter-summary">
        <span role="status">{{ t("{shown} av {total} händelser", { shown: shown.length, total: displayed.length }) }}</span>
        <button v-if="filtering" type="reset" class="button small">{{ t("Rensa filter") }}</button>
      </div>
    </form>
    <div v-if="displayed.length && !shown.length" class="event-no-match">
      <p>{{ t("Inga händelser matchar filtren.") }}</p>
      <button type="button" class="button small" @click="clearFilters">{{ t("Rensa filter") }}</button>
    </div>
    <ol v-else-if="displayed.length" class="event-history-list">
      <li v-for="item in shown" :key="item.id" class="event-history-item" :data-severity="item.severity" :data-kind="classifyEvent(item).kind" :data-category="classifyEvent(item).category">
        <CircleAlert v-if="item.severity === 'error'" :size="20" aria-hidden="true" />
        <AlertTriangle v-else-if="item.severity === 'warning'" :size="20" aria-hidden="true" />
        <Info v-else :size="20" aria-hidden="true" />
        <div class="event-history-content">
          <div class="event-history-meta">
            <strong>{{ severityText(item.severity) }}</strong>
            <span class="event-kind">{{ eventLabel(item) }}</span>
            <span v-if="item.repository" class="event-history-repository">{{ item.repository }}</span>
            <time :datetime="new Date(item.timestamp).toISOString()">{{ new Date(item.timestamp).toLocaleString(locale) }}</time>
          </div>
          <p>{{ item.message }}</p>
        </div>
        <button v-if="eventIssue(item)" type="button" class="button small event-open-issue" :aria-label="t('Öppna #{number} i {repository}', { number: eventIssue(item)!.number, repository: eventIssue(item)!.repository })" @click="emit('openIssue', eventIssue(item)!.repository, eventIssue(item)!.number)">{{ t("Öppna #{number}", { number: eventIssue(item)!.number }) }}</button>
      </li>
    </ol>
  </dialog>
</template>

<style scoped>
.event-history-dialog { width: min(68rem, calc(100vw - var(--space-8))); max-height: calc(100dvh - var(--space-8)); padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--space-4); background: var(--surface); color: var(--text); overflow: auto; }
.event-history-dialog::backdrop { background: var(--dialog-backdrop); }
.event-history-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
h2 { margin: 0; font-family: Manrope, sans-serif; font-size: 22px; }
h3 { margin: 0 0 var(--space-3); font-size: 14px; }
.event-history-description { color: var(--muted); font-size: 12px; margin: var(--space-2) 0; }
.event-history-list, .event-current-errors ul { list-style: none; padding: 0; margin: 0; }
.event-history-item { --event-color: var(--event-other); display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: start; gap: var(--space-1) var(--space-2); padding: var(--space-2) 0 var(--space-2) var(--space-2); border-top: 1px solid var(--line); border-left: 4px solid var(--event-color); }
.event-history-item[data-kind="started"] { --event-color: var(--event-started); }
.event-history-item[data-kind="integration"] { --event-color: var(--event-integration); }
.event-history-item[data-kind="closed"] { --event-color: var(--event-closed); }
.event-history-item[data-kind="reopened"] { --event-color: var(--event-reopened); }
.event-history-item[data-kind="returned"] { --event-color: var(--event-returned); }
.event-history-item[data-kind="changed"] { --event-color: var(--event-returned); }
.event-history-item[data-kind="sync"] { --event-color: var(--event-sync); }
.event-history-item[data-kind="recovery"] { --event-color: var(--event-recovery); }
.event-history-item[data-kind="update"] { --event-color: var(--event-update); }
.event-history-item[data-kind="cache"] { --event-color: var(--event-cache); }
.event-history-item[data-kind="notification"] { --event-color: var(--event-notification); }
.event-history-item[data-kind="timer"] { --event-color: var(--event-timer); }
.event-kind { display: inline-flex; align-items: center; gap: var(--space-1); min-height: 20px; font-size: 11px; color: var(--text); }
.event-kind::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--event-color); flex: none; }
.event-filters { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); margin: var(--space-3) 0; }
.event-filters > label { flex: 0 1 12rem; }
.event-filters label { display: grid; gap: var(--space-1); font-size: 11px; color: var(--muted); min-width: 0; }
.event-filters select, .event-filters input { min-width: 0; min-height: 32px; font: inherit; font-size: 13px; color: var(--text); background: var(--surface); border: 1px solid var(--input-border); border-radius: var(--space-2); padding: 0 var(--space-2); }
.event-filters > .event-filter-text { flex: 1 1 14rem; }
.event-filter-summary { flex: 1 1 100%; display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); font-size: 12px; color: var(--muted); }
.event-no-match { padding: var(--space-4) 0; border-top: 1px solid var(--line); }
.event-no-match p { margin: 0 0 var(--space-2); }
/* One shared column (#492): the open button slot has the same width on every row, so times and buttons share straight right edges. */
/* The first track also holds the row's 4px colour edge and left padding, which a subgrid places inside its edge tracks. */
.event-history-list { --event-icon-track: calc(20px + 4px + var(--space-2)); display: grid; grid-template-columns: var(--event-icon-track) minmax(0, 1fr) auto; }
.event-open-issue { grid-column: 3; align-self: center; justify-self: end; white-space: nowrap; }
.event-history-item > svg { color: var(--muted); }
.event-history-item[data-severity="error"] > svg { color: var(--accent-red); }
.event-history-item[data-severity="warning"] > svg { color: var(--accent-amber); }
.event-history-meta { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-3); font-size: 11px; }
.event-history-meta strong, .event-history-meta time { min-height: 20px; display: inline-flex; align-items: center; }
.event-history-meta time { margin-left: auto; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.event-history-content, .event-current-error { min-width: 0; overflow-wrap: anywhere; }
.event-history-repository { min-width: 0; font-size: 12px; line-height: 20px; color: var(--muted); }
.event-history-content p, .event-current-error p { margin: var(--space-2) 0 0; white-space: pre-wrap; font-size: 13px; line-height: 1.5; }
.event-history-content p { margin-top: 2px; line-height: 1.4; }
.event-current-errors { margin-top: var(--space-4); padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--space-2); }
.event-current-error + .event-current-error { border-top: 1px solid var(--line); margin-top: var(--space-4); padding-top: var(--space-4); }
.event-current-error .button { margin-top: var(--space-3); }
.event-current-errors > p { margin: var(--space-4) 0 0; font-size: 12px; color: var(--muted); }
@media (pointer: coarse), (max-width: 650px), (max-width: 950px) and (max-height: 500px) { .event-history-dialog button, .event-filters select, .event-filters input { min-width: 44px; min-height: 44px; } }
@media (max-width: 650px) {
  .event-history-list { grid-template-columns: var(--event-icon-track) minmax(0, 1fr); }
  .event-open-issue { grid-column: 2; justify-self: start; }
  .event-filters > label { flex: 1 1 9rem; }
  .event-filters > .event-filter-text { flex-basis: 100%; }
}
</style>
