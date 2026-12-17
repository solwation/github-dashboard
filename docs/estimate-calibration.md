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
# Replay the Statistics setting (adaptive 90-day fallback) instead of the board's:
node scripts/audit-estimates.mjs --window=statistics [owner/repository ...]
```

It needs an authenticated GitHub CLI (`gh`) and takes about six minutes for all
solwation repositories (around 9,000 issues and a few hundred GraphQL points). Progress
goes to stderr; it waits when the GraphQL rate limit runs low. Commit the new history line
together with the model change it measures, or on its own after a model change has landed.

**What is measured.** For every closed, non-coordination issue whose last work period has a
known start, the script asks the app's own code what the board would have forecast at that
work start: `repositoryEstimate` (40 closures in 30 days since #510 and the anomaly filter from
#447) calibrates from only the issues closed strictly *before* the start,
and `issueGroupEstimate` gives the issue's forecast, with a parent sized by the sub-issues that
existed at its start (#472). The actual duration is the app's measured active work
(`closedWorkMs`, integration waits removed, #392), or for a parent with same-repository
sub-issues the group's work (`closedIssueGroupOutcome`). The replay lives in
`src/lib/estimate-audit.ts` and has no copy of the model. Sizing uses the issues' current
title, body and labels; original forecasts are not stored. Sub-issues in other repositories
and earlier closure/reopening cycles are not replayed.

**Window variants (#521).** Since #519 the board calibrates from the last 30 days only
(`adaptiveWindow: false`); Statistics keeps the adaptive 90-day fallback from #447 over its
full closing history. The replay defaults to the board (`--window=board`), since the history
should measure what users see on the board; `--window=statistics` replays the fallback.
Each line records its variant in `estimateWindow` (schema 2), and a new line is compared only
with the last line of the same variant. Schema 1 lines (the first two) predate the field and
replayed the Statistics setting.

**How to read a line.** Fields: `recordedAt` (UTC), `mainCommit` (the main commit the
measured checkout is based on), `commit` (the checkout itself), `modelRevision` (last commit
touching `estimates.ts`, `story-points.ts` or `statistics-estimates.ts`; `modelDirty` when the
checkout changes them), `estimateWindow` (`board` or `statistics`; absent in schema 1 lines,
which replayed `statistics`), `baselineRef` when set. Rows: `repositories` holds public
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

### Model change, 2026-12-17 (#510)

Candidates were replayed with the same code path as the audit on one fetch of all ten
repositories (raw content in memory or a private scratch file, deleted afterwards). Each
repository's oldest 70 % of forecasts is the development segment used to choose; the latest
30 % is the holdout used to confirm. Adoption rule from #510: pooled holdout within ×2 or
median error improves, and no repository with at least 30 evaluated forecasts in a segment
loses more than 2 percentage points of within ×2 (checked on `all` and `holdout`).

| Candidate | Dev within ×2 | Dev median error | Holdout within ×2 | Holdout median error | Holdout bias | Worst repository (pp) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (median, linear size, 30 samples, 4× filter) | 52.5 % | ×1.93 | 48.6 % | ×2.04 | +11.8 % | 0.0 |
| Bias factor ×1.1 | 52.2 % | ×1.93 | 49.1 % | ×2.03 | +1.6 % | −4.4 |
| Bias factor ×1.2 | 52.1 % | ×1.93 | 49.3 % | ×2.02 | −6.9 % | −7.6 |
| 60th percentile of rates | 52.6 % | ×1.92 | 49.5 % | ×2.01 | −6.4 % | −6.6 |
| Mean of rates | 53.2 % | ×1.90 | 49.8 % | ×2.01 | −4.9 % | −5.5 |
| Filter 6× | 52.9 % | ×1.90 | 49.3 % | ×2.03 | +7.7 % | −1.0 |
| Filter 8× | 53.0 % | ×1.89 | 49.5 % | ×2.03 | +6.7 % | −1.6 |
| No extreme filter | 52.9 % | ×1.90 | 49.3 % | ×2.03 | +1.3 % | −3.3 |
| 15 samples | 53.6 % | ×1.88 | 47.6 % | ×2.10 | +10.6 % | −8.2 |
| 40 samples | 53.2 % | ×1.91 | 49.7 % | ×2.01 | +12.4 % | −2.0 |
| 50 samples | 52.7 % | ×1.91 | 50.4 % | ×2.00 | +11.0 % | −5.0 |
| 14-day window | 52.5 % | ×1.93 | 48.4 % | ×2.05 | +11.3 % | −2.2 |
| Ignore size | 52.7 % | ×1.91 | 48.9 % | ×2.06 | +10.1 % | −6.6 |
| √size | 53.5 % | ×1.88 | 49.4 % | ×2.02 | +9.7 % | −1.6 |
| size^1.5 | 49.6 % | ×2.01 | 46.3 % | ×2.14 | +16.0 % | −6.0 |
| Median per size (≥ 5 closures of that size) | 52.9 % | ×1.91 | 48.5 % | ×2.06 | +10.0 % | −3.9 |
| Linear size, 40 samples, 6× | 53.3 % | ×1.90 | 50.2 % | ×2.00 | +6.2 % | −1.1 |
| **√size, 40 samples, 6× (adopted)** | **54.1 %** | **×1.88** | **51.5 %** | **×1.95** | **+4.7 %** | **−1.6** |
| √size, 40 samples, 6×, ×1.05 | 54.4 % | ×1.86 | 52.0 % | ×1.93 | −0.2 % | −4.9 |
| √size, 50 samples, 6× | 53.8 % | ×1.89 | 51.6 % | ×1.93 | +3.9 % | −6.6 |

**Findings.** Work time grows far more slowly than points: in the repositories with at least 40
1-point issues the median 3-point issue took only about 1.1–3.6 times as long as the median 1-point issue, and explicit
labels behave alike (label 5 ≈ 3.3 × label 1). A linear scale therefore forecast 1-point
chores too short and 3-point work too long; the median ratio hid this as a modest positive
bias. Plain bias corrections (a factor, a higher quantile or the mean) move the median bias
towards zero but trade hits in one repository for misses in another and fail the 2 pp rule.
Shorter histories are noisier; a slightly longer cap (40) and a looser interruption filter
(6×) help a little each. Exponents between 0.4 and 0.7 score within a few tenths of a point
of √size on the development segment, so √ was chosen as the simplest.

**Adopted model.** An issue of *p* points is forecast as √*p* × the calibrated time of a
1-point issue, which is the median of duration ÷ √points over the latest 40 usable closures
in 30 days, after discarding rates above 6 × the raw median. Story points shown on the board,
point labels and the stored Statistics sizes are unchanged, so no cache migration is needed;
forecasts, timeouts, the Statistics time-per-point and estimate-deviation series and the
explanatory texts follow the new rule.

| Row (same data, before → after) | All within ×2 | Holdout within ×2 | Holdout median error |
| --- | ---: | ---: | ---: |
| solwation/booster-ai | 56.4 → 58.3 % | 57.6 → 66.7 % | ×1.80 → ×1.55 |
| solwation/dirigenten-och-orkestern | 60.9 → 59.8 % | 53.6 → 53.6 % | ×1.90 → ×1.92 |
| solwation/github-dashboard | 31.6 → 38.3 % | 33.8 → 39.2 % | ×2.85 → ×2.37 |
| solwation/kvarteret-lunden | 48.0 → 51.7 % | 41.1 → 52.3 % | ×2.32 → ×1.86 |
| solwation/lunden-3d-apartment | 43.8 → 45.0 % | 45.5 → 47.1 % | ×2.23 → ×2.10 |
| private (2 repositories) | 61.3 → 63.3 % | 53.2 → 54.7 % | ×1.92 → ×1.85 |
| **total (10 repositories)** | **51.3 → 53.3 %** | **48.6 → 51.5 %** | **×2.04 → ×1.95** |

The largest losses are one repository's `all` segment (−1.1 pp, one forecast of 92) and one
private repository's holdout (−1.6 pp, one forecast of 61), both within the 2 pp rule. The
history line recorded after the change (model `1932475`, a few more closed issues) is the
authoritative after-value: total 53.3 % within ×2 (holdout 51.4 %, median error ×1.96, median
bias +5.2 %), the dashboard repository 38.2 % (holdout 38.0 %).

**Limits.** The improvement is modest: within ×2 is still about one forecast in two, and the
dashboard repository, whose work ranges from one-minute chores to multi-hour UI changes with
a 1–3 point scale, stays near 40 %. The spread of durations within one size is wider than any
calibration can remove; better sizing would need signals the text does not carry. The
replays use the current title, body and labels rather than stored original forecasts, the
candidates were explored and scored on the same history (the holdout reduces but does not
remove selection bias), and pooled numbers are dominated by the two busiest repositories.

### Board window, 2026-12-17 (#521)

The first two history lines and the #510 candidate replays used `repositoryEstimate`'s default,
the adaptive 90-day fallback. After #519 the board no longer uses that fallback, so a new
comparison base was needed that measures exactly the board's setting. Both models were
replayed under both settings on one fetch of all ten repositories (raw content in a private
scratch file, deleted afterwards):

| Model (same data, board window) | Dev within ×2 | Dev median error | Holdout within ×2 | Holdout median error | Holdout bias | All within ×2 | Worst repository (pp) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Before #510 (`44dc1ba`: linear size, 30 samples, 4×) | 52.4 % | ×1.93 | 48.9 % | ×2.03 | +11.8 % | 51.4 % | 0.0 |
| #510 (√size, 40 samples, 6×) | 54.1 % | ×1.88 | 51.5 % | ×1.96 | +5.3 % | 53.3 % | −1.6 |

The `statistics` setting gives the same figures for both models, to the forecast: of about 7,000 replayed work
starts, 26 had fewer than three usable closures in the preceding 30 days, and none of them had
three usable closures in the 90-day fallback either, so the fallback never changed a forecast.
The first two lines and the #510 choice therefore also describe the board. #510's rule still
holds under the board setting: pooled holdout within ×2 48.9 → 51.5 % and median error
×2.03 → ×1.96 improve; the largest loss among repositories with at least 30 evaluated
forecasts is one private repository's holdout, −1.6 pp (one forecast of 61), within the 2 pp
limit. No adjustment was needed.

The history line recorded with `--record` on main `2d2c617` (model `dee512a`) is the first
`board` line (schema 2): total within ×2 53.3 % (holdout 51.5 %, median error ×1.96, median
bias +5.3 %), the dashboard repository 38.3 % (holdout 38.4 %). Later board lines compare
against it; the schema 1 lines stay the `statistics` series. The variants can diverge in
future when a repository resumes after a pause of 30–90 days.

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
