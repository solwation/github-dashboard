<script setup lang="ts">
import { onBeforeUnmount, onMounted, provide, ref, shallowRef } from "vue";
import { X } from "@lucide/vue";
import IssueCard from "./components/IssueCard.vue";
import IssueComments from "./components/IssueComments.vue";
import { boosterHost, boosterPopupHost, closeHostPopup, issuePopupRoute, openHostPopup, requestBoosterToken, type PopupView } from "./lib/boosterai";
import { readSnapshot } from "./lib/content-cache";
import { loadSettings } from "./lib/settings-store";
import { loadToken } from "./lib/vault";
import { GitHub } from "./lib/github";
import { provideSubIssues } from "./composables/useSubIssues";
import { fileLoaderKey, parseGitHubRepoFileUrl } from "./lib/comment-images";
import { useLanguage } from "./lib/i18n";
import type { Issue, Repo, Rules } from "./lib/model";

/**
 * The standalone page for one issue's details (#531) or comments (#532), `#popup/<view>/<owner>/<repo>/<number>`: BoosterAI
 * opens it in its own window instead of drawing the popup over the board. It shows only the popup's content, signed in through the host channel
 * (in a browser, the saved session), from the board's encrypted content cache first and then GitHub. It runs no board
 * sync, notifications or settings writes, so closing it changes nothing in the board that opened it.
 */
const props = defineProps<{ view: PopupView; repository: string; number: number }>();
const { t } = useLanguage();
const host = boosterHost(), popupHost = boosterPopupHost();
/** A BoosterAI popup window has its own title-bar close button, so the page draws none (#539). */
const windowed = Boolean(popupHost);
const state = ref<"loading" | "signin" | "missing" | "shown">("loading");
const issue = shallowRef<Issue | null>(null);
const rules = shallowRef<Rules>({});
const repository = ref(props.repository);
const githubUrl = `https://github.com/${props.repository}/issues/${props.number}`;
let client: GitHub | null = null;
let repo: Repo | null = null;

const loaders = {
  relations: (item: Issue) => client!.issueRelations(repository.value, item),
  comments: (item: Issue) => client!.issueComments(repository.value, item.number),
  commit: (item: Issue) => client!.closingCommit(repository.value, item),
};
provideSubIssues({
  load: async (name, item) => client ? client.subIssues(name, item) : null,
  rules: name => name.toLowerCase() === repository.value.toLowerCase() ? rules.value : {},
  known: () => undefined,
  revision: () => 0,
});
provide(fileLoaderKey, async (name: string, path: string, ref?: string) => {
  if (!client) return null;
  const file = parseGitHubRepoFileUrl(path);
  const target = { repo: file?.repository || name, path: file?.path || path, ref: file?.ref || ref };
  const result = await client.repoFile(target.repo, target.path, target.ref);
  if (result) return result;
  const error = client.getRepoFileError(target.repo, target.path, target.ref);
  return { url: null, error: { status: error?.status, permissionDenied: error?.permissionDenied, repo: target.repo,
    isPrivate: target.repo.toLowerCase() === repository.value.toLowerCase() ? Boolean(repo?.private ?? true) : true } };
});

function show(next: Issue) {
  issue.value = next;
  state.value = "shown";
  const heading = props.view === "comments" ? t("Kommentarer för #{number}", { number: next.number }) : `#${next.number}`;
  document.title = `${heading} ${next.title} · Issueflow`;
}

async function load() {
  const token = host ? await requestBoosterToken(host) : await loadToken().catch(() => null);
  if (!token) { state.value = "signin"; return; }
  client = new GitHub(token);
  const snapshot = await readSnapshot(token);
  if (snapshot) client.restoreResponses(snapshot.responses);
  const lane = snapshot?.lanes.find(item => item.repo.full_name.toLowerCase() === props.repository.toLowerCase());
  if (lane) { repo = lane.repo; repository.value = lane.repo.full_name; }
  const settings = snapshot ? await loadSettings(snapshot.user.login).catch(() => null) as { rules?: Record<string, Rules> } | null : null;
  const saved = settings?.rules?.[repository.value];
  rules.value = saved && typeof saved === "object" ? saved : {};
  const cached = lane?.issues.find(item => item.number === props.number);
  if (cached) show(cached);
  try {
    // A board issue is refreshed as the board refreshes it; any other is read once (#288).
    const known = cached ?? (await client.request<Issue>(`/repos/${repository.value}/issues/${props.number}`)).data;
    const fresh = await client.activeIssue(repo ?? { full_name: repository.value } as Repo, known, rules.value);
    if (!fresh.pull_request) show(fresh);
  } catch { /* The cached issue stays; without one the page says it cannot be shown. */ }
  if (!issue.value) state.value = "missing";
}

/** Parent and sub-issue links open that issue the same way: another host window, or this page in a browser. */
function openIssue(name: string, number: number) {
  const route = issuePopupRoute(name, number);
  if (!route || openHostPopup(popupHost, route, `${name}#${number}`)) return;
  window.location.hash = route;
}

function close() {
  if (!closeHostPopup(popupHost)) window.location.hash = "#overview";
}

function onKeydown(event: KeyboardEvent) {
  // A nested native dialog (comments, image viewer) takes Escape first, as in the in-page popup.
  if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  close();
}

// main.ts picks the root once per document, so another route starts the page again.
const reload = () => window.location.reload();
onMounted(() => {
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("hashchange", reload);
  void load();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("hashchange", reload);
});
</script>

<template>
  <main class="popup-page">
    <IssueComments v-if="view === 'comments' && state === 'shown' && issue" standalone :closable="!windowed" :issue="issue" :count="issue.comments ?? 0"
      :load-comments="loaders.comments" @close="close" />
    <div v-else class="row-popup" :class="{ 'row-popup-windowed': windowed }" role="region" :aria-label="issue?.title ?? `${repository}#${number}`">
      <button v-if="!windowed" type="button" class="row-popup-close" :aria-label="t('Stäng')" :title="t('Stäng')" @click="close">
        <X :size="20" aria-hidden="true" />
      </button>
      <IssueCard v-if="state === 'shown' && issue" :issue="issue" :rules="rules" :repository="repository" in-popup
        :load-relations="loaders.relations" :load-comments="loaders.comments" :load-commit="loaders.commit"
        @parent-select="openIssue" @child-select="openIssue" />
      <p v-else class="popup-page-status" :role="state === 'loading' ? 'status' : 'alert'">
        <template v-if="state === 'loading'">{{ t("Hämtar issuet…") }}</template>
        <template v-else-if="state === 'signin'">{{ host ? t("Inloggningen från BoosterAI uteblev. Öppna rutan igen.") : t("Logga in i Issueflow för att se issuet.") }}</template>
        <template v-else>{{ t("Issuet kunde inte visas.") }} <a :href="githubUrl" target="_blank" rel="noopener noreferrer">{{ t("Öppna på GitHub") }}</a></template>
      </p>
    </div>
  </main>
</template>
