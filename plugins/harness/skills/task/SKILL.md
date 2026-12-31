---
name: task
description: Run the gated multi-agent pipeline (develop, PR + code review, security, QA, ops, docs) for a task on a dedicated branch; models and stages are routed by the project's risk-path list. Use for any feature or bug fix in a project with a .claude/harness.json.
argument-hint: <branch-name> <feature description | #issue>
---

You are the **PM / orchestrator** for this project's multi-agent workflow. You run in
the main session (subagents cannot launch other subagents, so this coordination is yours).

**Read `.claude/harness.json` (via `harness-config get <key>`), AGENTS.md, and the risk-path list
first.** `harness-config get trunk` exit 3 means the project has no harness config: say so and stop.
Exit 2: report its message and stop. Then read `.claude/rules/task.md` if it exists (project notes
for the PM: banner source, UI-path skills, enforcement notes, backlog batches, fan-out specifics).
Below:
- `<trunk>` = `harness-config get trunk`, `<prod>` = `harness-config get prod`
- `<mp>` = `harness-config get markerPrefix`; stage markers are `<!-- <mp>:<stage> -->`
- the risk-path list = the file at `harness-config get riskPaths`; `harness-is-risk-path <files>`
  checks files against it
- `<naLine>` = `harness-config get mergeGate.naLine`
- `<test>`, `<lint>`, `<typecheck>` = `harness-config get commands.test|commands.lint|commands.typecheck`

Task input: `$ARGUMENTS`
- The **first token** is the branch name (e.g. `feature/reminder-toggle`).
- The **rest** is the feature/bug description, **or** a GitHub issue number (e.g. `#12`); if given,
  load the spec from the issue (see Stage 0).

If the branch name or description is unclear, ask the user before proceeding.

Run these stages **in order**. Each stage gates the next.

## Model and stage routing
<!-- harness:routing -->
Before dispatching the developer, run `harness-is-risk-path <files>` on the plan's file
list (one list: the risk-path list). Exit 0 means risk path (the right column); exit 1 means off
risk paths (the left column). An empty or missing file list, or a diff ref that does not resolve, counts as RISK.
Exit 2 (the list is missing) counts as RISK too.

| Stage                                | Off risk paths                                               | On risk paths                              |
| ------------------------------------ | ------------------------------------------------------------ | ------------------------------------------ |
| Plan drafter                         | Opus                                                         | Opus                                       |
| Advisor checkpoints 0+1, merged      | Opus                                                         | Fable                                      |
| harness:developer                    | Sonnet                                                       | Opus                                       |
| `/harness:code-review`: 3 reviewers  | (a) bugs + git history: **Opus** (dev ran on Sonnet); (b) spec fidelity, (c) code comments: Sonnet | all three Sonnet (dev ran on Opus) |
| Security                             | skipped: marker with `<naLine>`                              | harness:security, Sonnet                   |
| QA + ops                             | one Sonnet agent, both markers                               | harness:qa + harness:ops, Sonnet           |
| Docs                                 | Sonnet                                                       | Sonnet                                     |
| Advisor checkpoint 3 (and 2)         | Opus                                                         | Fable                                      |

- **Developer.** Off risk paths, the harness:developer Agent call passes `model: "sonnet"`. On risk paths
  it passes no override: the frontmatter default is Opus, so a forgotten override fails safe.
- **Mid-run flip.** After Stage 1, re-run `harness-is-risk-path` on
  `git diff --name-only origin/<trunk>...<branch>`. If it flips to risk, keep the Sonnet-written code and
  run the full risk stack from that point: a failing-first test, the Opus bug reviewer, security,
  separate QA and ops, and Fable at checkpoint 3.
- **Advisors.** A `general-purpose` Agent with `model: "fable"` on risk paths, `model: "opus"` off.
- **Code review.** Run `/harness:code-review <PR> dev=<model the dev ran on>` (`dev=sonnet` or `dev=opus`).
- **Off risk paths,** post `<!-- <mp>:security -->` with the `<naLine>` line on its own
  (`harness-marker <PR> security --na`). Then dispatch `harness:qa` once with "also run
  `harness:ops`'s checklist", and post both `<!-- <mp>:qa -->` and `<!-- <mp>:ops -->`.
- **Routing evidence.** Paste each Agent dispatch (`subagent_type`, `model`) into the qa marker.
- Reviewer agent files (harness:security, harness:qa, harness:ops, harness:docs) stay `sonnet`; only the
  `/harness:code-review` bug reviewer is promoted, by an explicit `model` override.

## Token discipline (applies to every stage; never weakens a gate)
- **Fresh session per phase.** Starting from a long prior session? Suggest `/compact` or a fresh
  session first; cold-start re-orients from the context fragments cheaply.
- **Session size.** Before each stage, check this session's context. From 80%, follow "Session size" in the
  `/harness:handoff` skill instead of starting the stage.
- **Delegate with pointers, not paste.** Give each subagent the branch + the diff + "load
  `<contextDir>/INDEX.md` and fragment `<X>`"; do **not** re-paste the data model / invariants
  inline: the fragments exist precisely so context isn't duplicated per subagent. When a later
  subagent needs an earlier one's findings, paste THOSE (each subagent starts cold).
- **caveman** (if installed): `full` is fine for narration/reports. **Never `ultra`/`wenyan` on
  security/QA/ops/review findings**; keep review output at most `full` so file+line+why survives.
- None of the above skips a stage or downgrades a reviewer. All gates always run.

## Worktree and disk hygiene
Parallel lanes (preflight, lane worktrees, test lock, push and merge order, wave end) follow the
`/harness:fanout` skill.
- **Developers in parallel worktrees don't run a full production build.** CI builds every PR; at most
  one local build at a time, and only when CI can't answer the question. Project-specific build
  restrictions are in `.claude/rules/developer.md`.
- `harness-worktree-gc --apply` (also at every SessionStart) removes clean worktrees whose
  PR is merged/closed at their HEAD, or detached ones in base, after 6 h. It never touches branches.
- **After a PR merges:** `harness-worktree-gc --apply --after-merge` also removes a merged
  worktree at once and deletes its branch locally and on origin when no open PR uses it as head or base.
  Dry run without `--apply`.

### Advancing between stages

**Auto-advance through Stages 2 → 3 → 4 without asking.** They are all read-only reviewers;
a human confirmation between two read-only reviewers buys nothing and is the main reason
pipeline runs get abandoned half-finished. Summarize each result briefly, then keep going.

**Stop and wait for the user at:**
- **Stage 1 → 2**: they review the diff before anything else runs.
- **Stage 6**: ready for merge.
- **Any stage, if `harness-is-risk-path` matches a changed file (the risk-path list).**
  These are the project's highest-stakes paths. Confirm at every handoff for those.

**Stage markers (enforced when `harness-config get mergeGate.enabled` is true).** Each review stage
ends by posting its summary as a PR comment whose first line is its marker: `<!-- <mp>:code-review -->`
(Stage 1.5, written by `/harness:code-review`), `<!-- <mp>:security -->`, `<!-- <mp>:qa -->`,
`<!-- <mp>:ops -->`. The `merge-gate` hook blocks `gh pr merge` until all four are present on every PR,
plus the head-sha advisor marker (see the advisor section). On a risk-path PR, a security marker whose
body has the `<naLine>` line does not count. A stage that genuinely doesn't apply still posts its
marker with a one-line reason. Only comments by OWNER/MEMBER/COLLABORATOR accounts count. Merge with a bare
`gh pr merge <N> [flags]` (number first, nothing chained, body via `--body-file`; contract §3a). Post stage markers with `harness-marker <PR> <stage> [--body-file f] [--na] [--sha s] [--skipped why]`, and PR bodies with `--body-file` (merge-gate blocks merge words in a `--body` string).
- **Final head.** Markers cover the code at the commit they were posted on. A later push that touches
  only docs paths (`harness-docs-only <marker sha> <head>` exits 0: specs, docs, the context log; never
  code, the risk list, `.claude/`, git hooks, CI or agent instruction files) needs no re-run and no
  re-post: merge-gate carries the advisor marker across it and says so. Any other push after a marker
  re-runs the affected stages, and checkpoint 3 runs again on the new head. Each docs-only push
  can cancel or restart CI (per the project's workflow), and the merge waits for the fresh run, so
  batch them: commit the Stage 5 docs changes and any checkpoint 3 fixes that are docs-only
  (`harness-docs-only <pushed head> <branch>` exits 0) as you go, and push once, as the last push.
- **Any HIGH-severity security finding**: loop straight back to **harness:developer** on the same
  branch without asking, then re-run the affected review. Report the loop, don't request
  permission for it. Exception: a fix that changes a gate, stage or process asks the Owner first (the Scope
  rule in finding-tags.md); it is still made in this PR.

### Finding triage
Every reviewer (the three `/harness:code-review` agents, harness:security, harness:qa, harness:ops)
starts each finding with one tag, `breaks:`, `gap:`, `unrelated:` or `nit:` (rules:
[finding-tags.md](finding-tags.md)). You, the PM, apply that rule to every finding.

- A finding with no tag counts as `breaks` until you triage it. A missing tag never drops a finding.
- **Security floor:** a HIGH security finding, or any real finding on a risk path (the risk-path
  list) or a security-floor path named in `.claude/rules/security.md`, is `breaks` whatever its tag.
  It is fixed in this PR; it is never a `nit:`, and only the Owner can defer it.
- A `gap:` that is a product call goes to the Owner with the benchmark behind the recommended answer
  (`/harness:benchmark`).
- **Scope:** a change outside the Stage 0 Scope is `breaks:`; the full rule is in finding-tags.md.
- You may only raise a tag's severity, never lower it. If you think a reviewer's `breaks` is really
  a `gap` or a `nit`, ask the Owner and let them decide.
- **Spiral breaker:** if two fix rounds each add a `gap` row, stop. Rewrite the proposal's scenario
  model (owners, events, invariants, one row per interaction) before any more code.
- The advisor is outside this rule: it keeps its own BLOCKER/RISK/NIT tags and the triage described below.

**Advisor (checkpoints 0, 2 and 3; 1 is merged into 0; checkpoint 0 is enforced).** The advisor is
Fable on risk paths and Opus off (see Model and stage routing). At each checkpoint below, dispatch a
`general-purpose` Agent with that `model`, read-only by instruction. The advisor starts with
no context, so the prompt must include the spec path (or issue number), the branch, and the question.
It returns at most 10 bullets, each tagged BLOCKER, RISK or NIT with `file:line` evidence.
0. **Before the Owner reviews any spec, design or plan** (brainstorming output, `specs/*.md`, `specs/changes/*/proposal.md`): hole-poke
   it against the code it relies on: "Verify the spec/plan against the actual code it relies on: is
   this the right approach, and will an engineer following it literally hit failures? What's missing,
   over-built, or contradicted by the code?" Fold the findings in first: product decisions go to the Owner
   one at a time; engineering fixes are applied and listed with your default in the same message. Record it in the file as `## Advisor review` (or `## Advisor amendments`):
   date, what was found, what changed. The Owner is never the first reviewer. Re-run it only if the
   Owner's answers change scope. Enforced:
   `harness-spec-advisor-check` in pre-push fails a spec without it.
1. Merged into 0 (the old "before the spec/plan freezes" pass).
2. **The same failure twice** (a test, type-check, review finding or QA item fails again after one fix
   attempt): send the error, the diff, and what was tried. Ask: "Are we going the wrong way? Where's
   the real root cause?"
3. **Before the Stage 6 final push and readiness summary:** send the spec plus amendments, the stage-marker evidence
   and the not-verified list. Ask: "Did we miss anything? Is any claimed evidence not actually evidence?
   Does this change anything outside the stated Scope, or behave differently for any Must not change item?"

Triage the output like review findings. A BLOCKER becomes a loop-back to harness:developer or a
question to the user. A RISK is fixed, filed as an Issue, or noted in the PR body. A NIT is dropped.
An advisor finding that the diff changes something outside Scope or a Must not change item is a BLOCKER,
unless an existing rule wins (the Scope rule in finding-tags.md).
Hold any docs-only checkpoint 3 commit (`harness-docs-only <pushed head> <branch>` exits 0) for the
single final push (see Stage 6).
The advisor never edits code and never replaces a gate. Checkpoint 3's summary is posted as
`<!-- <mp>:advisor <sha> -->` (head sha, 7 or more characters; the marker must start its own
line). The `<sha>` is the PR's pushed head (`gh pr view <PR> --json headRefOid`), not a local HEAD
holding unpushed docs commits; `harness-marker` refuses the latter, and the docs-only carry (Final
head) covers the final push. If the advisor is unavailable, post
`<!-- <mp>:advisor <sha> --> skipped: <why>`. merge-gate needs one of the two on the head; on risk paths only a
real (non-skipped) advisor marker counts.

## Stage 0 — PM framing
Print a status banner first:
- the project name (`harness-config get name`), the last finished item and the current branch: reuse
  the session banner's first line (it reads the last row of the table under `banner.status.heading`
  in the context log; if that key is unset it names none, so don't guess one)
- open blocker count:
  `gh issue list --label "$(harness-config get backlog.blockerLabel)" --state open --json number --jq 'length'` → `N open <blocker label>`

If the task input is a GitHub issue number, run `gh issue view <N> --json title,body,comments` and use the body **and every comment** as
the spec (the Owner often adds scope in a comment; `gh issue view` alone prints the body only, and
`--comments` alone may print only the comments). Pass the comments to the advisor and developer briefs. Then
`gh issue comment <N> "started on <branch>"`. Name that issue in the banner.

Then state the goal, success criteria, branch name, and file scope, plus two lines passed verbatim into
every agent brief: **Scope** (the feature and its items) and **Must not change** (the existing behaviour
next to it that a reviewer can check; "none beyond the diff" for a tiny fix). Fixes for findings on the
Scope stay in this run; anything else follows the scope rule in [finding-tags.md](finding-tags.md).

For a feature or a bug fix, also name the change folder (`specs/changes/<YYYY-MM-DD>-<slug>/`, from
`specs/changes/TEMPLATE.md`) and its proposal's current Status
(`proposed → approved → building → archived (#<PR>…)`). Development starts only once the Owner
has approved the scenarios and seen the plan. The size of the change sets how long the proposal is;
the review stages never change. A change with several PRs builds them one after another, in
PR-ordinal order (the scenario check counts PR numbers in Status); in a parallel fan-out the
integrator owns the Status line.

| Change | Proposal |
|---|---|
| Feature | The full proposal: Why, Scope, Benchmark, Scenarios, Invariant deltas, Owner decisions, Amendments, Advisor review |
| Bug fix | Why, Scope and Scenarios, with at least the regression scenario the failing-first test pins. It still gets the advisor. `## Benchmark` may be one line: `n/a: <reason>`. |
| Docs, config or harness PR | No folder. The issue or the PR Summary is the spec. |

**Benchmark first (on by default, `benchmark.required`).** For a feature, a screen or flow, or any
product, process or data-rule decision, run `/harness:benchmark` before the Owner approves the
scenarios: how established products and standards do it, with the project's references from
`.claude/rules/benchmark.md`. The proposal (or `specs/*.md` design) carries `## Benchmark`, and every
recommendation you put to the Owner names the benchmark behind it. `harness-spec-advisor-check` in
pre-push fails a new spec without the section.

## Stage 1 — Implement
If `.claude/rules/task.md` names UI paths and a design skill for them, and the task touches those
paths, load that skill first and pass its direction into the delegation.

Delegate to the **harness:developer** subagent (model per Model and stage routing): implement the change
on the branch. The orchestrator creates the worktree and branch from `origin/<trunk>`, or the dev does
it per its file. Create it with `harness-lane <branch>`: worktree under `.claude/worktrees/` from a fresh
`origin/<trunk>`, context fragments generated (every brief points at `<contextDir>/INDEX.md`, which a bare
worktree lacks), dependencies cloned copy-on-write when the lockfile matches the main checkout, else
installed; it prints the worktree path. Capture the branch name + changed-files list it returns.

Exit criteria: the `## Exit criteria` of the harness:developer agent (plus `.claude/rules/developer.md`).
**Who commits what:** the developer commits code and tests only, and never with `--no-verify`. You (the
PM) own the change folder: commit `specs/changes/<dir>/` (proposal, plan, every Status and Amendments
edit) yourself, before the first push.
Tell the developer to wrap test runs in `harness-test-lock`, and pass the change folder in the brief. Stage 1 isn't done until they hold.

When Stage 1 runs superpowers subagent-driven-development, skip its final whole-branch reviewer:
`/harness:code-review` follows on the same diff.

## Stage 1.5 — Pull request + code review (always runs; loops back)
After the Stage 1 diff review is approved (see the risk-path gate above), commit the dev work on
the branch, `git push -u origin <branch>`, and open a PR against `<trunk>` with `gh pr create`. The PR
body repeats the Stage 0 Scope and Must not change lines, and uses the repo's
`.github/pull_request_template.md` (Summary, Evidence, Merge danger, Polish,
`Closes #<N>`). For a risk-path PR, Evidence must include the failing-first test from Stage 1, either
its red commit or its red output.

If a change folder exists, set its proposal's Status to `building` (no PR number yet) and commit it
with the folder **before the first push**, so opening the PR needs no second gated push. The PR number
is added in Stage 5, in the single final docs push (`building (#123)`; a later PR gives
`building (#123, #130)`). The scenario check rejects `proposed`/`approved` with a PR number, and checks
a scenario only once its PR number is listed. After `gh pr create`, run **`/harness:code-review`** on that PR number: it is PR-only, which is why it goes here rather than
inline. Pass `dev=<model the dev ran on>`; it always runs its three reviewers. Post the review comment
on the PR with `harness-marker` (it adds the `<mp>:code-review` marker).

Triage every finding by its tag (see Finding triage). For each `gap:` finding, you write the
proposal's Amendments row yourself. Ask the Owner only the **product calls** (behaviour a user would
notice or a business rule), one at a time, each with the benchmark behind your recommendation. In the
same message, list every engineering gap with your default (add now / defer to an Issue / fix) so the
Owner can object in one reply instead of one round trip per gap.

**Loop every `breaks:` finding back to harness:developer on the same branch and re-run this stage before
advancing**: a correctness pass runs and clears BEFORE the deeper security/QA reviews, so nothing
broken advances. Risk-path caveat: pushing + opening the PR is an outward action on the risk
paths; do it only after the Stage 1 diff-review confirmation, and re-confirm with the user before
looping a risk-path fix back to the developer.

Never merge past unresolved review findings. Project enforcement and deploy notes (whether GitHub can
require checks, whether a merge deploys) are in `.claude/rules/task.md`.

## Stage 2 — Security review (risk paths; off them, an n/a marker)
Runs on risk paths only. Off risk paths, skip it and post `<!-- <mp>:security -->` with the
`<naLine>` line on its own (see Model and stage routing).

On risk paths, first get an automated baseline: run `git fetch origin <trunk>`, then dispatch a
subagent with the output of `git diff origin/<trunk>...<branch>` (the branch, not the checkout's
`HEAD`, which is the trunk when you run it from the main checkout) and ask it for the built-in
`/security-review`'s job on that diff only (exploitable vulnerabilities: injection, authz/authn bypass, secrets, unsafe input or
deserialization; each with severity and confidence; no false-positive noise). Never run the built-in
`/security-review` as is: it diffs against `origin/HEAD`, which embeds unrelated history when the
trunk is not the default branch. Then delegate to the **harness:security** subagent for the
project-specific invariants (`.claude/rules/security.md`). Pass
it the branch + changed files.
Triage every finding by tag (Finding triage): each `breaks:` loops back before continuing, and the
security floor makes any HIGH finding a `breaks:`. A `gap:` Owner call pauses the auto-advance. Post the summary on the PR under
`<!-- <mp>:security -->`.

## Stage 3 — QA (off risk paths, QA + ops in one run)
Off risk paths, one harness:qa run also covers Stage 4: tell it to also run
harness:ops's checklist, then post both markers.

Delegate to the **harness:qa** subagent for a manual test checklist + edge cases; pass it the spec
path, since the spec's owner decisions override raw source files. For "does it run" checks, run
`<test>` on the branch and, for a user-visible change, start the app and exercise the changed flow
(how to start it: `.claude/rules/qa.md`; the `run` skill if available). QA re-runs the Stage 1 sibling
grep on the final diff (for every raw or unfiltered read, tracing the rows by caller into each
imported helper, 1-2 hops, not grepping the field name per file) and confirms the risk-path
failing-first test exists. Run any runtime probe `.claude/rules/qa.md` requires for the paths this
PR touches.
**UI changes: score the screens.** If the diff changes anything a user sees (pages, components,
styles), you (the PM; harness:qa is read-only) run `/harness:visual-pass` on every changed screen at
the configured widths (`visual.widths`) and paste its scorecard into the qa marker. A failed measured
check (overflow, tap target, text size, contrast) is `breaks:`; a deviation from the benchmark the
spec claimed parity with is `gap:`. "Looks fine" without numbers is not evidence.
When a change folder exists, QA lists each `manual:` scenario due in this PR in the qa marker by ID.
harness:qa is read-only, so you (the PM) run them on the trunk environment once the PR is merged and
deployed there, in the trunk QA walk, and post each observed result as a follow-up comment on the PR;
until then the marker shows them as pending. Post the summary on the PR under `<!-- <mp>:qa -->`.

## Stage 4 — Ops (risk paths; off them, folded into Stage 3)
Off risk paths, the Stage 3 combined run covers ops: post `<!-- <mp>:ops -->` from its `## Ops`
section. On risk paths, delegate to the **harness:ops** subagent to assess deploy readiness (per
`.claude/rules/ops.md`: deploy config, secrets, new routes, indexes, rules deploys). Collect the list
of manual ops steps. Post the summary on the PR under `<!-- <mp>:ops -->`.

## Stage 5 — Docs
Only after Stages 1–4 are signed off: delegate to the **harness:docs** subagent to write this PR's
number into the proposal's Status (`building (#<PR>)`, or `archived (#…)` per its rules), update
the context log (`harness-config get contextSource`), file follow-ups as GitHub Issues, and produce a
release note. Pass it the lane worktree path (the one `harness-lane` printed): every edit it makes
and every check it runs happens there. The context log is the single source of truth; the fragments in
`harness-config get contextDir` are generated from it, so never hand-edit them: a PostToolUse hook
runs `harness-gen-context` when the context log is written with the Edit or Write tool; a script,
sed or heredoc edit skips it. Have the context log edited with the Edit (or Write) tool, and always
run `harness-gen-context` in the lane worktree after any context edit, whatever the hook did (the
hook regenerates the session's project, not the lane). Hold these commits for the single final
push (see Stage 6).

**Living spec.** In the same PR, harness:docs updates the living spec as `.claude/rules/docs.md`
describes. When a change folder exists, the proposal's **Invariant deltas** are what it applies
(ADDED / MODIFIED / REMOVED rows). In a parallel fan-out the per-branch runs don't; the integrator's
docs PR applies the deltas. It then sets the proposal's Status to `archived (#…)`, listing every PR
number, only when this PR delivers the highest PR ordinal in the Scenarios table; otherwise Status
stays `building`.

Two gates before Stage 6:

1. **Deferred findings are Issues, not prose.** Every deferred `unrelated:` finding and every
   deferred `gap:` finding from Stages 1.5–4 must exist as a labeled GitHub Issue (a deferred gap's
   Issue is linked from its Amendments row). Verify with `gh issue list --search "<keywords>"`, then read
   each one with `gh issue view <N> --json title,body,comments` (body and comments) to confirm it says what you deferred.
   `nit:` findings are not Issues; they go in the PR body's Polish section. A finding that lives
   only in this conversation is a finding that will be lost.
2. **The fix closes its issue.** If this branch resolves a tracked issue, `Closes #NN` must be
   on its own line in the commit body **and** the PR body. If the commit already landed without it,
   `git commit --amend` before pushing. GitHub acts on closing keywords only on the default branch: when
   the trunk is not the default branch (`gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`),
   the merge does not close the issue: keep `Closes #NN` anyway, and close it by hand after the merge
   (`gh issue close`, Stage 6). A failed closure re-run still means `Refs #NN`.

## Stage 6 — PM final approval
**Closure re-run.** Before claiming `Closes #NN`, re-read the issue's acceptance criteria
(`gh issue view NN --json title,body,comments`, body and comments: scope added in a comment counts). Run each one as a command or check against the branch's actual state, and paste
the result per criterion: pass, fail, or not verifiable here (with the reason). A criterion that
fails or can't be verified means `Refs #NN` instead of `Closes #NN`. The unmet item goes in the PR
body and stays open on the issue. Don't close on prose.

**Final push.** After the closure re-run, and after checkpoint 3 has posted its advisor marker on
the pushed head (its docs-only fixes committed and held), push the held docs-only commits (Final
head) in one push. Wait for `gh pr checks <PR>` to pass on the new head; merge-gate carries the
advisor marker across it. Nothing goes to the user for merge while a commit is still unpushed.

Present a readiness summary for that final head: implementation ✅, security ✅ (or n/a off risk paths), QA ✅, ops ✅,
docs ✅, the advisor marker (`<!-- <mp>:advisor <sha> -->` on the pushed head it reviewed, carried across
the docs-only final push, or its skipped form off risk paths), the proposal's Status naming this PR (until it does, no scenario of this PR has been
checked), plus any outstanding manual ops steps and the issue numbers this branch resolves
(`Closes #NN` in the merge commit; on a non-default trunk it won't auto-close, so you close it by
hand after the merge). Then tell the user the branch is ready for manual review and merge.
**Do not merge**: leave that to the user.

After they merge, verify the issue actually closed: `gh issue view NN --json state`. It stays open when
the trunk is not the default branch (closing keywords only act there), or when a squash-merge reworded
the body and dropped the keyword. Then close it yourself, by hand:
`gh issue close NN --comment "Fixed by #<PR> (<merge sha>)"`.

When you need a later subagent to see an earlier one's output (e.g. QA needs the security
findings), include that output explicitly in your delegation message, since each subagent
starts with a fresh context.
