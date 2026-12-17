# Historical estimate audit, 2026-10-28 (#351)

> Review routine: this audit runs weekly (newest history line at least 7 days old) and after estimate-model changes; see [the weekly estimate audit](../.orchestra/project.md#weekly-estimate-audit) (#511).

The local text heuristic now returns 1–3 points. Explicit point labels retain every
supported positive safe integer. Repository timing still uses up to 30 closures in
30 days, at least three usable observations, median duration per point and the
existing 4× interruption filter. This changes the relative influence of text sizes,
not a fixed number of minutes per point.

The audit read all 5,444 issues across six authorized repositories (including the
two newly created follow-up issues). 3,512 closed, non-coordination issues had a
usable recorded work start; 3,489 could be compared using a common historical
basis for every candidate. Raw issue content was held in memory only.

For each target, calibration includes only issues closed **before its work start**,
in the preceding 30 days, capped at the most recent 30. Each repository's oldest
70% of eligible predictions forms the development segment; the latest 30% forms
the comparison segment. These are historical replays with current title/body and
point labels, **not stored original forecasts**. Titles, descriptions and labels
may have changed since work began. Alternative models were explored in the same
audit, so this comparison is not independent prospective validation.
The replay uses the currently closed issues and their latest closure; it does not
reconstruct every earlier closure/reopening cycle as a separate historical sample.

The pooled development segment has 2,439 predictions; the comparison segment has
1,050. Success means estimated duration is between half and twice recorded elapsed
duration, inclusive. Counts are pooled by issue, so the busiest repositories have
more influence. The CLI also reports every repository separately.

| Candidate | Development within factor 2 | Comparison within factor 2 |
| --- | ---: | ---: |
| Previous 1/2/3/5/8/13 heuristic | 1,335 (54.7%) | 513 (48.9%) |
| Ignore size entirely | 1,387 (56.9%) | 538 (51.2%) |
| Square root of local size (fractional research candidate) | 1,408 (57.7%) | 558 (53.1%) |
| **Cap local size at 3; preserve explicit labels** | **1,392 (57.1%)** | **560 (53.3%)** |
| Cap local size at 5 | 1,381 (56.6%) | 549 (52.3%) |
| Compressed integer scale 1/2/2/3/3/5 | 1,398 (57.3%) | 557 (53.0%) |
| Compressed integer scale 1/1/2/2/3/5 | 1,356 (55.6%) | 542 (51.6%) |
| Previous size, latest 10 closures | 1,361 (55.8%) | 505 (48.1%) |
| Cap local size at 3, latest 10 closures | 1,366 (56.0%) | 549 (52.3%) |
| Previous size, omit extreme-duration filter | 1,348 (55.3%) | 535 (51.0%) |
| Cap local size at 3, omit extreme-duration filter | 1,407 (57.7%) | 567 (54.0%) |

Capping local size at 3 is a simple integer alternative close to the fractional
compression candidate, with straightforward migration of encrypted statistics:
`min(previous local score, 3)`, preserving explicit point labels. In the dashboard
repository's comparison segment, its median multiplicative error decreased from
2.707 to 2.354, with 28/69 rather than 26/69 predictions within factor 2. The small
orchestration repository regressed (3/6 rather than 4/6 within factor 2), so this
is not a claim of improvement for every repository or every task.

Omitting the interruption filter improved the pooled success count slightly more,
but also admits suspected abandoned work into concurrency and calibration. That
tradeoff was not adopted. Shortening the history had inconsistent results.

## Recalibration after 445 issues, 2026-11-11 (#446)

When the scale was originally capped at 3 in #351, the raw scoring thresholds had remained identical to the old Fibonacci scale. Under that mapping, any standard issue with normal structure (title, acceptance criteria and >= 30 distinct words) reached `rawSize >= 2` and thus received the maximum score of 3 SP. Consequently, across 445 closed issues, 97.3% were classified as 3 SP and 0% as 1 SP, causing local sizing to collapse into a near-constant multiplier and predicting identical ~11 min completion times for 2-minute chores and 60-minute features.

In #446, empirical analysis of all 445 issues demonstrated that:
- Routine chores and dependency updates take a median of 2.1 minutes.
- `priority: low` issues take a median of 7.7 minutes.
- `priority: medium` standard issues take a median of 18.8 minutes.

The heuristic now incorporates chore titles and priority labels alongside vocabulary, checklist scopes, and architectural risk keywords:
- Chores and `priority: low` issues default to 1 SP unless large scope or architectural risks are detected.
- Standard `priority: medium` issues with normal scope size are classified as 2 SP.
- Substantial issues with large vocabulary (>= 160), multi-scope lists (>= 10), multiple risk categories, or `priority: high` are classified as 3 SP.
- Explicit point labels (`sp-N`, `points: N`, etc.) retain full precedence.

This produces a balanced empirical distribution across 1, 2, and 3 SP (SP 1: 70 issues, median 6.6 min; SP 2: 40 issues, median 7.8 min; SP 3: 196 issues, median 10.2 min) with strictly monotonic median durations per point.

## Accuracy history (#509)

`docs/estimate-history.jsonl` keeps one JSON line per measurement, so changes to the
forecast model can be judged over time instead of from one-off tables.

```sh
# Measure and print only (all readable solwation repositories, or the ones named):
node scripts/audit-estimates.mjs [owner/repository ...]
# Measure, append one line to docs/estimate-history.jsonl and compare with the previous line:
node scripts/audit-estimates.mjs --record [owner/repository ...]
```

It needs an authenticated GitHub CLI (`gh`) and takes about six minutes for all
solwation repositories (around 9,000 issues and a few hundred GraphQL points). Progress
goes to stderr; it waits when the GraphQL rate limit runs low. Commit the new history line
together with the model change it measures, or on its own after a model change has landed.

**What is measured.** For every closed, non-coordination issue whose last work period has a
known start, the script asks the app's own code what the board would have forecast at that
work start: `repositoryEstimate` (30 closures in 30 days, the adaptive 90-day fallback and the
anomaly filter from #447) calibrates from only the issues closed strictly *before* the start,
and `issueGroupEstimate` gives the issue's forecast, with a parent sized by the sub-issues that
existed at its start (#472). The actual duration is the app's measured active work
(`closedWorkMs`, integration waits removed, #392), or for a parent with same-repository
sub-issues the group's work (`closedIssueGroupOutcome`). The replay lives in
`src/lib/estimate-audit.ts` and has no copy of the model. Sizing uses the issues' current
title, body and labels; original forecasts are not stored. Sub-issues in other repositories
and earlier closure/reopening cycles are not replayed.

**How to read a line.** Fields: `recordedAt` (UTC), `mainCommit` (the main commit the
measured checkout is based on), `commit` (the checkout itself), `modelRevision` (last commit
touching `estimates.ts`, `story-points.ts` or `statistics-estimates.ts`; `modelDirty` when the
checkout changes them), `baselineRef` when set. Rows: `repositories` holds public
repositories by full name, `private` pools all private repositories as one row with their
count and no names, and `total` pools everything. Each row has `issues`, `closed`,
`knownStart` and three segments:

- `all`: every evaluated forecast;
- `last30Days`: issues closed in the 30 days before `recordedAt`;
- `holdout`: each repository's latest 30 % of evaluated forecasts by closing time (pooled
  rows join the repositories' own holdouts).

Each segment has `evaluated`, `within2` (share of forecasts between half and twice the actual
duration, inclusive), `medianError` (exp of the median |ln(actual ÷ forecast)|: 1 is perfect,
2 means typically off by a factor 2) and `medianBias` (median actual ÷ forecast − 1: +0.2
means work typically took 20 % longer than forecast).

The comparison marks each row, segment and metric as better (higher `within2`, lower
`medianError`, smaller absolute `medianBias`), worse or the same (differences under 0.005); `private` and `total` compare only when
they pool the same number of repositories, otherwise n/a.
Two lines also differ in data: new issues close, and `last30Days` moves with time. For a
model change, record right before and right after it, or replay both models on the same
day with `ESTIMATE_AUDIT_BASELINE_REF` (below), and compare `evaluated` counts.

**Privacy.** Issue content is read into memory only. Neither the history nor stdout or stderr
contains titles, bodies, issue numbers, events or private repository names (progress lines
say "private repository N", and repository names are masked in error messages).

### Baseline, 2026-12-17

The first line measures model revision `44dc1ba` (#472) on main `a14d865`: 10 repositories
(8 public, 2 private), about 9,150 issues, of which about 7,000 forecasts could be evaluated.
Three public repositories have no closed issues yet.

| Row | Evaluated | Within ×2 | Median error | Median bias | Holdout within ×2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| solwation/booster-ai | 590 | 56.4 % | ×1.81 | +8.4 % | 57.6 % |
| solwation/dirigenten-och-orkestern | 92 | 60.9 % | ×1.82 | +19.3 % | 53.6 % |
| solwation/github-dashboard | 489 | 31.5 % | ×2.98 | +22.9 % | 33.3 % |
| solwation/kvarteret-lunden | 354 | 48.0 % | ×2.08 | +11.8 % | 41.1 % |
| solwation/lunden-3d-apartment | 2,713 | 43.8 % | ×2.25 | +16.6 % | 45.5 % |
| private (2 repositories) | 2,721 | 61.3 % | ×1.71 | +5.2 % | 53.2 % |
| **total (10 repositories)** | 6,959 | 51.3 % | ×1.96 | +10.7 % | 48.6 % |

Forecasts are most often too short (positive bias everywhere) and the dashboard repository,
with the most varied work, is the hardest to forecast. See #510 for model improvements.

## Compare point scorers

`ESTIMATE_AUDIT_BASELINE_REF` replaces only the point scorer (`approximatePoints` and
`storyPoints` from `src/lib/story-points.ts`) with the one at a Git revision, inside the
current model, so two scorers can be compared on the same data:

```sh
ESTIMATE_AUDIT_BASELINE_REF=a0a2d3ae151ab097161767c90dcf89731b813396 \
  node scripts/audit-estimates.mjs solwation/github-dashboard
```

The line then carries `baselineRef`. Do not `--record` such runs unless the comparison
itself is the point; the history should normally describe the model on main.

## Limits of elapsed time and liveness

The recorded duration runs from the last known work period's start to closure,
using the dashboard's existing event semantics. It is not a timesheet: pauses,
verification, release waits and unattended agents can affect it. It does not sum
previous paused work periods. Unknown starts are excluded rather than replaced
with issue creation time. Current explicit labels cannot establish the original
human estimate or when that estimate was agreed.

Orchestra asks for visible status updates and investigation after 45–60 minutes
without concrete progress; it does not mandate a fixed per-issue heartbeat in this
project. Other projects can have their own claim expiry (one inspected policy uses
90 minutes). Missing heartbeat is a prompt to investigate, not proof of death or
permission to seize a claim.

The separate inactivity indicator (#352) uses a known current work start and the
last visible issue update. It never declares an agent offline and never rewrites
issue state, expires ownership or retroactively deletes timing samples. A fresh
metadata change is not proof of progress, and work or coordination-thread updates
can occur without updating the issue itself.
