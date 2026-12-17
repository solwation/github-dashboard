import { computed, inject, provide, shallowRef, watchEffect, type ComputedRef, type InjectionKey } from "vue";
import { column, type Issue, type Rules } from "../lib/model";
import { boardNow } from "../lib/clock";
import { closedIssueGroupOutcome, closedIssueOutcome, ESTIMATE_WINDOW_DAYS, historySamples, MAX_HISTORY_SAMPLES, nextHistoryExpiry, otherRepositoryMembers, repositoryEstimate, issueGroupSize, subIssueGroupWork, type EstimateBasis, type HistorySample, type SubIssueGroupWork, type SubIssueWork } from "../lib/estimates";
import { useNow } from "./useNow";
import { useSubIssues } from "./useSubIssues";
import { provideSubIssueWork } from "./useSubIssueWork";

interface GroupScope { rules: Rules; members: Map<number, Issue>; children: ReadonlyMap<number, readonly SubIssueWork[]>; external?: ReadonlySet<number> }
const groupScopeKey: InjectionKey<ComputedRef<Map<string, GroupScope>>> = Symbol("issue-group-scope");

const outcomeKey: InjectionKey<ComputedRef<{ now: number; histories: Map<string, HistorySample[]> }>> = Symbol("issue-outcomes");

type Group = { issues: Issue[]; rules?: Rules };
const issueEstimatesKey: InjectionKey<ComputedRef<Map<string, EstimateBasis>>> = Symbol("issue-estimates");

/**
 * Shared repository calibration, refreshed with filtered data or history expiry, never per issue tick.
 * `combined` says the repositories share one board estimate, so cards cut sub-issue walks like it (#287).
 * Returns each open estimated parent's group size at a time (#472), for the In progress timeout.
 */
export function provideIssueEstimates(groups: () => Map<string, Group[]>, combined: () => boolean = () => false) {
  const now = useNow(at => Math.min(86400000, ...[...groups().values()].flatMap(entries => entries.map(group => {
    const expiry = nextHistoryExpiry(group.issues, at, { rules: group.rules, sampleLimit: MAX_HISTORY_SAMPLES + 1, adaptiveWindow: false });
    return expiry === null ? Infinity : expiry - at;
  }))), { board: true });
  const bases = computed(() => new Map([...groups()].flatMap(([repository, entries]) => {
    const group = entries[0];
    return group ? [[repository, repositoryEstimate(group.issues, now.value, { rules: group.rules, adaptiveWindow: false }).basis] as const] : [];
  })));
  provide(issueEstimatesKey, bases);
  // Sub-issues the column/overview badges already loaded, plus each repository's open estimated
  // issues, so a parent's card can apply the same group rule (#281).
  const children = provideSubIssueWork();
  const scopes = computed(() => {
    const repositories = [...groups()];
    const external = combined() ? otherRepositoryMembers(repositories.map(([, entries]) => entries[0] ?? { issues: [] })) : [];
    return new Map(repositories.flatMap(([repository, entries], index) => {
      const group = entries[0];
      if (!group) return [];
      const rules = group.rules ?? {};
      const members = new Map(group.issues.filter(issue => {
        if (issue.pull_request) return false;
        const state = column(issue, rules);
        return state === "progress" || state === "backlog";
      }).map(issue => [issue.id, issue] as const));
      return [[repository, { rules, members, children: children.value, external: external[index] }] as const];
    }));
  });
  provide(groupScopeKey, scopes);
  provide(outcomeKey, computed(() => ({ now: now.value, histories: new Map([...groups()].flatMap(([repo, entries]) => {
    const group = entries[0];
    return group ? [[repo, historySamples(group.issues, now.value, { rules: group.rules, sampleLimit: MAX_HISTORY_SAMPLES + 1 })] as const] : [];
  })) })));
  return {
    /** Changes whenever loaded sub-issues or estimated members change, so watchers can re-run. */
    scopes,
    groupSize: (repository: string, issue: Issue, at: number) =>
      issueGroupSize(issue, groupWorkIn(scopes.value.get(repository), issue, at, bases.value.get(repository)?.windowDays)),
  };

}

/** The repository's label rules as the estimates use them, so a card tells waiting from active work (#392). */
export function useIssueRules(repository: () => string | undefined) {
  const scopes = inject(groupScopeKey, undefined);
  return () => scopes?.value.get(repository() ?? "")?.rules ?? {};
}

export function useIssueEstimateBasis(repository: () => string | undefined) {
  const bases = inject(issueEstimatesKey, undefined);
  return computed(() => bases?.value.get(repository() ?? ""));
}

/**
 * Sub-issue work below this issue at a given time, using only sub-issues the badges already
 * loaded; null until they are loaded or when the issue is not an open estimated parent.
 */
export function useIssueGroupWork(issue: () => Issue, repository: () => string | undefined) {
  const scopes = inject(groupScopeKey, undefined);
  const basis = useIssueEstimateBasis(repository);
  return (at: number): SubIssueGroupWork | null => groupWorkIn(scopes?.value.get(repository() ?? ""), issue(), at, basis.value?.windowDays);
}

function groupWorkIn(scope: GroupScope | undefined, issue: Issue, at: number, windowDays = ESTIMATE_WINDOW_DAYS): SubIssueGroupWork | null {
  if (!scope || !(issue.sub_issues_summary?.total) || !scope.members.has(issue.id) || !scope.children.has(issue.id)) return null;
  return subIssueGroupWork(issue, scope.members, at, scope.rules, windowDays, scope.children, scope.external);
}

export function useClosedIssueOutcome(issue: () => Issue, repository: () => string | undefined) {
  const context = inject(outcomeKey, undefined);
  const relations = useSubIssues();
  const loaded = shallowRef<{ key: string; children: Issue[] | null }>();
  let run = 0;
  watchEffect(onCleanup => {
    const current = issue(), repo = repository(), total = current.sub_issues_summary?.total ?? 0;
    if (!repo || total < 1 || !relations) return;
    const key = `${repo.toLowerCase()}:${current.id}:${current.updated_at}:${relations.revision(repo)}`;
    const request = ++run;
    let active = true;
    onCleanup(() => { active = false; });
    void relations.load(repo, current).catch(() => null).then(values => {
      if (!active || request !== run) return;
      loaded.value = { key, children: values?.map(value => relations.known(value.repository, value.issue.id) ?? value.issue) ?? null };
    });
  });
  return computed(() => {
    const current = issue(), repo = repository(), histories = context?.value.histories.get(repo ?? "") ?? [], now = context?.value.now ?? boardNow();
    const total = current.sub_issues_summary?.total ?? 0;
    if (total < 1) return closedIssueOutcome(current, histories, now);
    if (!repo || !relations) return null;
    const key = `${repo.toLowerCase()}:${current.id}:${current.updated_at}:${relations.revision(repo)}`;
    const children = loaded.value?.key === key ? loaded.value.children : undefined;
    if (!children || children.length !== total) return null;
    return closedIssueGroupOutcome(current, children, histories, now);
  });
}
