import { computed, type StyleValue } from "vue";
import { ownWork } from "../lib/estimates";
import type { Issue } from "../lib/model";
import { timeProgressColor, timeProgressFraction, timeProgressStep, timeProgressThresholdMs, timeProgressWakeMs, TIME_PROGRESS_WIDTH_STEP } from "../lib/time-progress";
import { useIssueEstimateAt } from "./useIssueForecast";
import { useNow } from "./useNow";

/**
 * Background time progress for an In progress card or row (#493). Uses the card's own forecast
 * (estimate, group size, calibration) and the issue's own active work time, like the timeout, so it
 * shows nothing while waiting for integration, without an estimate or without a known start.
 */
export function useTimeProgress(props: { issue: Issue; repository?: string; inProgress: boolean; active?: boolean; overrunPercent?: number; timedOut?: boolean }) {
  const { estimateAt, rules } = useIssueEstimateAt(props);
  const sample = (at: number) => {
    if (!props.inProgress) return null;
    const own = ownWork(props.issue, rules(), at);
    const estimate = own.running ? estimateAt(at) : null;
    const threshold = estimate ? timeProgressThresholdMs(estimate.totalMs, props.overrunPercent) : null;
    return estimate && threshold !== null ? { spentMs: own.spentMs, totalMs: estimate.totalMs, threshold } : null;
  };
  const now = useNow(at => {
    const current = sample(at);
    return current ? timeProgressWakeMs(current.spentMs, current.threshold) : Infinity;
  }, { board: true, active: () => props.active !== false });
  const fraction = computed(() => {
    const current = sample(now.value);
    if (!current) return null;
    return props.timedOut ? 1 : timeProgressFraction(current.spentMs, current.totalMs, props.overrunPercent);
  });
  const style = computed<StyleValue | undefined>(() => {
    const current = sample(now.value);
    if (fraction.value === null || !current) return undefined;
    const color = timeProgressColor(current.spentMs, current.totalMs, props.overrunPercent, !!props.timedOut);
    return {
      "--time-progress": String(timeProgressStep(fraction.value, TIME_PROGRESS_WIDTH_STEP)),
      "--time-progress-caution": `${Math.round(color.caution * 100)}%`,
      "--time-progress-heat": `${Math.round(color.heat * 100)}%`,
      "--time-progress-depth": `${Math.round(color.deep * 100)}%`,
    };
  });
  return { fraction, style };
}
