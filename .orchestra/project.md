# github-dashboard orchestra policy

Read [AI.md](../AI.md), this policy, then the versioned [shared core](shared/ORCHESTRA.md)
through its [read map](shared/ORCHESTRA.md#read-map). This file holds only this project's
settings, deviations and procedures; everything else follows the core and the
[Issueflow guide](../public/ISSUEFLOW.md). Explicit user instructions and platform limits
take precedence.

## Run settings

- Triggers: `/orkester`, `$orkester` or a plain-language orchestration request.
- Chat and agent-created work issues: the core [chat intake](shared/ORCHESTRA.md#turn-chat-requests-into-work)
  as a **scoped task** (core default), also after an idle watch ends.
- Empty scope: a **queue session** instead of the core's default
  [bounded pass](shared/COORDINATION.md#run-a-bounded-pass): work the repository's
  startable backlog, then run the [final review and watch](#final-review-and-watch).
- Questions: the `user question` label ([Issueflow](../public/ISSUEFLOW.md#user-questions)).
  It does **not** block publication; reserve `blocked` for real technical blockers,
  which stop the Action gate. Release rule in a pass or session: only the Actions gate
  publishes ([publishing](#publishing-and-delivery)).
- Heartbeat and stale-work limits: none (core default). Time limits: core defaults.

## Issueflow and queue

- Repository `solwation/github-dashboard`; coordination issue
  [#97](https://github.com/solwation/github-dashboard/issues/97). This project does not
  inherit Lunden's other queues, capacity limit or report intake.
- Issueflow: this project maintains the canonical guide,
  [public/ISSUEFLOW.md](../public/ISSUEFLOW.md); resolve it under the shared
  [authority procedure](shared/ISSUE-WORKFLOW.md). The bundled offline copy never
  replaces it or becomes a second edited source. After this project changes the guide,
  propose the snapshot refresh as an issue in `solwation/dirigenten-och-orkestern`
  without waiting for the next session's comparison.
- Priority: exactly one canonical label with an impact/urgency rationale under
  [AI.md](../AI.md#issues-and-priority); never change an existing priority without user
  direction.
- Trusted authors and acceptance: core default
  ([trust](shared/ORCHESTRA.md#trust-issue-authors-and-content)), `OWNER`, `MEMBER` or
  `COLLABORATOR`; acceptance label `accepted`. The repository is public and has no issue
  templates. An issue awaiting acceptance is unclaimed backlog: not startable, and it
  does not block the publication gate.
- Labels: coordination issues carry exactly `orkester` (excluded from selection);
  ownership uses the default `orkester: <session-id>` prefix, which is never a
  coordination label.
- Status and integration queue: one editable status comment in #97 (issue,
  owner/phase, file responsibilities, worktree, capacity, latest checkpoint, the
  integration queue) plus the private checkpoint, with the fields of
  [coordinate and recover](shared/COORDINATION.md#coordinate-and-recover).
- Fetch the complete open-issue queue also before each resume and integration, not only
  at the core's selection, claim and idle points.
- Waiting for deployment uses no active slot.

## Capacity, ownership and progress

Capacity is measured on this machine before each assignment, resume and integration;
there is no fixed worker count. Compute `free_cores = nproc - max(0, load1 - own load)`
and `free_mem = MemAvailable - 2 GiB`; capacity is
`min(floor(free_cores / 1.5), floor(free_mem / 1.5 GiB))`, at least one active issue
while startable work exists. A browser-suite worker costs 2 cores and 2 GiB. Available
tool slots and independent work may lower it; reserve resources for the conductor and
browsers rather than filling every slot. This value is the ceiling for the core's
[dynamic capacity](shared/ORCHESTRA.md#choose-the-smallest-useful-team), including
optional [`scripts/capacity.py`](shared/scripts/capacity.py) runs with that ceiling.
Other sessions' claims count towards their own capacity, but their machine load and
file ownership still matter.

Slots: the conductor's own implementation, integration review and verification each
take one; direct conductor implementation is allowed for very small changes or when
delegation is unavailable, recorded with its reason. Shared dependencies are read-only:
serialize package/lockfile changes.

Isolation: give each worktree its own `E2E_DEV_PORT`/`E2E_PREVIEW_PORT` (for example
5xxx/4xxx by issue number) and its own evidence/build paths. `playwright.config.ts`
starts servers on those ports with `--strictPort` and reuses an existing server only
with `E2E_REUSE_SERVER=1`, so a busy port fails instead of testing another checkout.
Expensive shared verification: Playwright browser suites, taken in turns.

Worktree roots ([clean up checkouts](shared/ORCHESTRA.md#clean-up-checkouts)):
`workingtree/<issue-N>` inside this checkout (core default; `/workingtree/` in
`.gitignore`) and Claude Code's Agent-tool `.claude/worktrees/` (ignored the same
way); `vitest.config.ts` excludes both so targeted runs never collect another checkout's
tests. Under WSL with the checkout on a Windows drive (`/mnt/*`), use `~/gd-wt/` on ext4
instead. Runtime-managed worktrees stay where the platform puts them. The session
review and conductor startup prune with
`.orchestra/shared/scripts/prune-worktrees.sh workingtree .claude/worktrees ~/gd-wt`
(include `~/gd-wt` when it exists; the script classifies only git checkouts, so
`.archive` and evidence folders there are left alone). Dry run first, then
`--apply --archive ~/gd-wt/.archive`, outside any checkout.

## Publishing and delivery

Delivery mode: **direct to `main`** (user authorization in AI.md); no PR mode. The Git,
publication-gate, story-closure, update-summary, release-note, technical-change and
Pages rules are in [AI.md](../AI.md#implementation-and-git); the core authorizes no
other deployment route and relaxes none of them. In short: main holds only finished,
verified work; only the Actions gate publishes; stories close right after verified
integration, keeping `needs-deploy` as metadata on the closed issue until Pages is
verified; technical changes are delivered after a local `npm run build` without
following their Action.

## Project phase hooks

Hooks follow [the shared hook contract](shared/ORCHESTRA.md#apply-project-hooks-at-each-phase);
[AI.md](../AI.md) and the sections above are the detailed source. The conductor owns
every hook unless the short plan names a worker. All are required when triggered; note
a false trigger only where it changes the expected evidence (for example
"instruction-only: no screenshots, release notes or `needs-deploy`"). Listed order is
execution order.

| Hook | Phase and trigger/timing | Procedure | Requirement and completion evidence |
| --- | --- | --- | --- |
| Issue and priority | `planning`: every change, entry | Create/reuse an issue with acceptance, one canonical priority and rationale ([AI.md](../AI.md#issues-and-priority)) | Issue linked in the plan before implementation |
| Read context | `planning`: every change, before the plan is final | `rg` for relevant code and instructions; read the AI.md rules the change touches (optional-data visibility, encrypted storage, accessibility, mobile layouts) | Plan names the 2–3 risk-based checks, UI matrix need and follow-up destination |
| Isolated checkout | `implementation`: every assignment, entry | Own worktree on a committed common baseline (ext4 under WSL), explicit file ownership, own ports and evidence folder ([capacity](#capacity-ownership-and-progress)) | Worktree and owned files recorded in the #97 status |
| Preserve and resolve | `implementation`: every change, exit | Preserve others' work; resolve conflicts completely, including Vue template markers; serialize package/lockfile changes | No unrelated edits or conflict markers; out-of-scope findings filed as issues |
| Release notes | `implementation`: published user-facing changes, exit | Update the day's bilingual entry in `src/release-notes.json` ([AI.md](../AI.md#project-and-verification)); run `npx vitest run tests/release-notes.test.ts` | Entry in the same commit; none for instruction-only work |
| README | `implementation`: behavior or setup changes, exit | Update `README.md`/`docs/features.md`; update AI.md when the workflow changes | Docs match the delivered behavior |
| Targeted tests | `verification`: every code change | `npx vitest run <affected>` / `npx playwright test <affected>`; no routine full suite | Revision-bound results; untested behavior is never claimed |
| UI matrix | `verification`: changes affecting issue cards or list rows | [AI.md UI matrix](../AI.md#project-and-verification): Cards and List at 1600×1000, 1000×900, mobile 390×844 and 844×390 (plus 320×568 for density/truncation), relevant states, one reused public-data snapshot | Screenshots inspected for overlap, overflow and row height; no real issue fixtures committed |
| Design rules | `verification`/`review`: every UI change | Check new and changed UI against [DESIGN.md](../DESIGN.md): spacing/icon tokens, row alignment, theme tokens in both themes, accessible icon controls, reduced motion; run its checklist | Checklist outcome and alignment measurements (±1px) in the evidence; deviations fixed or filed |
| Build | `verification`: every change, before review | `npm run build` (conflict-marker scan, types, production output) | Green build at the reviewed revision |
| Integration review | `review`: every change, before delivery | Switch the handoff from `integration-ready` to `in-progress`, read the combined diff and evidence, inspect screenshots against acceptance, recheck conflict markers | Defects corrected and affected checks refreshed |
| Integrate main | `delivery`: every completed change | Fetch, rebase own commits (`--rebase-merges` for subtree imports), push `main` without force | Delivered commit on `origin/main` |
| Prepare publication | `delivery`: app changes, after integration | Keep `needs-deploy` on the closed story; update `src/update-summary.json` against the public baseline ([AI.md](../AI.md#implementation-and-git)) | Traceable prepared delta and separate publication status; never bypass the Actions gate |
| Check Action | `delivery`: every push to `main` that includes an app change (skip for technical changes) | Inspect the Build and deploy Pages run; distinguish a publication from a legitimately skipped deploy | Actual run outcome linked |
| Complete issue | `delivery`/`follow-up`: every tracked change, after verified integration | [Completion evidence](shared/ORCHESTRA.md#follow-up) with outcome, revision, checks, evidence and limits (UI: reviewed screenshots or why capture/upload was unavailable); close immediately, then remove the worktree. After publication append Pages evidence and remove `needs-deploy` | Closed without work/owner labels; unfinished acceptance stays open; a publication wait never returns a story to Backlog |
| Estimate audit | `review`: session or empty-queue project review when the newest `docs/estimate-history.jsonl` line is at least 7 days old (UTC), and after any delivery changing `src/lib/estimates.ts`, `src/lib/story-points.ts` or `src/lib/statistics-estimates.ts` | [Weekly estimate audit](#weekly-estimate-audit) | New history line committed as a technical change; regressions beyond the threshold filed; otherwise the comparison noted in the status |

Queue intake hooks: none.

## Final review and watch

Project review on an empty queue: the core
[defaults](shared/COORDINATION.md#review-the-project-on-an-empty-queue) (finding cap 5),
focused on recent changes, the AI.md rules on optional-data visibility, encrypted
storage, accessibility and mobile layouts, and DESIGN.md drift only where it is a
concrete defect.

Session review ([core](shared/COORDINATION.md#review-the-session), configured here
rather than added to): run it when the actionable queue is empty and the latest app
batch is published and verified (technical-only batches: once pushed, without waiting
for their Action). Besides the core areas, review acceptance, commits, code quality,
test evidence and live Pages behavior not yet reviewed in its final state. Reopen an
affected issue (clearing stale work/`needs-deploy` labels) or file a scoped issue.

### Weekly estimate audit

Requested by the user 2026-12-17 (#511). Run it during the session review or the
empty-queue project review only when the newest line in `docs/estimate-history.jsonl`
is at least 7 days old (UTC), and always after a delivery that changes the estimate
model (`src/lib/estimates.ts`, `src/lib/story-points.ts`,
`src/lib/statistics-estimates.ts`). Weekly keeps the busiest example projects
comparable without spending API quota on every review; monthly would be too sparse to
tie a regression to one change. Run `node scripts/audit-estimates.mjs --record` (all
readable `solwation` repositories, aggregates only, private repositories pooled without
names; see [docs/estimate-calibration.md](../docs/estimate-calibration.md)). Commit the
appended line as a [technical change](../AI.md#implementation-and-git) under a tracked
issue (create or reuse one per audit), after a local `npm run build`.

Compare with the previous line. When the within-factor-2 share for the holdout or the
last 30 days drops by more than 5 percentage points for a repository, or for the pooled
total, with at least 30 evaluated forecasts, file a priority-assessed issue linking both
lines and the model revisions between them. Smaller movement is ordinary variation:
record it in the history and the status comment only. A failed or partial run (rate
limit, unreadable repository) appends nothing and is retried at the next review.

### Idle watch

- Duration **60 minutes**, started only after the final work is solved, published,
  verified and reviewed without findings; this overrides the core's last-resolution
  start. Reset the full hour after the next completed, published, verified and reviewed
  batch.
- Poll the complete paginated queue about every **60 seconds**. Wait mechanism: the
  runtime's interruptible wait, such as a background
  [`wait-queue.py`](shared/scripts/wait-queue.py) on the 60-second interval (in
  interactive Claude Code a background command/timer or Monitor), never a scheduled
  job. A runtime that cannot wait (for example `claude -p`) finishes as a bounded pass
  and says so.
- Create no scheduled jobs or external messages. Record UTC last attempt/outcome, last
  successful complete queue check, the release/review time that started the watch and
  its deadline in the private checkpoint and #97.

## Shared version and maintenance

Imported as `.orchestra/shared` with Git subtree `--squash`: **v0.19.0**,
commit **f66d7aaea59284cd6eb3d89c7a67abb9bd728b65** from
[dirigenten-och-orkestern](https://github.com/solwation/dirigenten-och-orkestern),
under its [installation/update guide](shared/INSTALL.md) and
[contribution guide](shared/CONTRIBUTING.md). Keep project policy outside the subtree,
improve generic behavior upstream, and never subtree-push this project's files or
history. The subtree's own `AGENTS.md`, `AI.md`, `CONTRIBUTING.md`, `docs/` and example
adapter govern upstream maintenance only; this project's adapters stay at the
repository root.

### Upstream update discovery

The conductor runs the core
[update discovery](shared/INSTALL.md#check-for-upstream-updates) against
`solwation/dirigenten-och-orkestern` at startup/resume with its defaults (stable releases
and version tags, 24-hour reuse); results go to private state or the #97 status.

Standing user authorization (2026-10-28, [#356](https://github.com/solwation/github-dashboard/issues/356)):
automatically adopt newly detected stable orchestra versions from the official
upstream, without asking again or adding `user question` for the upgrade. This
overrides the core's proposal-only/optional-adoption default; no background scheduler
is installed. Create or reuse an ordinary tracked upgrade issue (installed/target
versions and exact SHAs, source links, applicability, host-policy effects, checks, next
action),
prioritized under AI.md. Review the full diff including skipped versions, migrate while
preserving this project's overrides, import the exact reviewed commit through the
squashed subtree update, update this pin and the README, and deliver as a technical
change after local build and integration review. Do not interrupt active work or start
unrelated queue work for an upgrade. A real technical blocker stays tracked with the
installed pin retained; honor any later explicit user deferral. Drafts, prereleases and
unreleased main commits are not targets.
