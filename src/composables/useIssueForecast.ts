import { computed } from "vue";
import { issueGroupEstimate, issueGroupSize } from "../lib/estimates";
import { storyPoints } from "../lib/story-points";
import type { Issue } from "../lib/model";
import { useIssueEstimateBasis, useIssueGroupWork, useIssueRules } from "./useIssueEstimates";
import { useNow } from "./useNow";

/** The forecast at any time, without a clock, for displays that wake on their own schedule (#493). */
export function useIssueEstimateAt(props: { issue: Issue; repository?: string; inProgress?: boolean }) {
  const basis = useIssueEstimateBasis(() => props.repository);
  const groupWork = useIssueGroupWork(() => props.issue, () => props.repository);
  const rules = useIssueRules(() => props.repository);
  const estimateAt = (at: number) => issueGroupEstimate(props.issue, basis.value?.msPerPoint, at, !!props.inProgress, groupWork(at), rules());
  return { basis, groupWork, rules, estimateAt };
}

/**
 * Repository calibration is shared; only this issue's display wakes at a rounded time change.
 * A parent's forecast deducts its sub-issues' spent time like the column badges (#281), once
 * those sub-issues have loaded; until then it shows the issue's own forecast. `size` is the
 * parent's group size (#472) and `ownSize` its own, which differ once the sub-issues outweigh it.
 */
export function useIssueForecast(props: { issue: Issue; repository?: string; inProgress?: boolean; active?: boolean }) {
  const { basis, groupWork, estimateAt } = useIssueEstimateAt(props);
  const now = useNow(at => {
    const estimate = estimateAt(at);
    if (!estimate || estimate.remainingMs === null || !estimate.counting) return Infinity;
    const remaining = estimate.remainingMs;
    const roundedChange = ((remaining - 30000) % 60000 + 60000) % 60000 || 60000;
    return Math.min(roundedChange, remaining || 1);
  }, { board: true, active: () => props.active !== false });
  const ownSize = computed(() => storyPoints(props.issue));
  const size = computed(() => issueGroupSize(props.issue, groupWork(now.value)));
  return { basis, estimateAt, estimate: computed(() => estimateAt(now.value)), size, ownSize };
}
