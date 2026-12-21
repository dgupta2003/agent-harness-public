# Keep each task to its feature (scope as a review check)

Date: 2026-12-21. Status: approved by the maintainer 2026-12-21.

## Why
In the v0.6.0 wave (#7–#10) child sessions drifted outside the feature they were given. The cost the
maintainer cares about is **unasked-for scope**: changes to other existing features, or side effects on
them. Review findings on the feature itself, and their fixes, are fine and need no extra sign-off; they
run through the normal pipeline in the same child session. Example of the line: lane D's new push-order
rules were fixes to its own item (in scope); lane C re-reviewing only its latest commit changed how the
gate works, a different feature (out of scope).

## Goals
- Every `/harness:task` run (fanned out or not) has a stated feature and the existing behaviour it must
  not change.
- A change to behaviour outside that feature is caught in review and taken out of the PR.
- Anything noticed outside the feature becomes an Issue, never a fix in this PR.
- Process and gate questions go to the orchestrator/Owner, never improvised by a lane.

## Non-goals
- No sign-off step for in-scope review fixes.
- No file or path fence, no new tool (approach B/C rejected).
- Cleanup of worktrees, branches and sessions at wave end: separate follow-up design.

## Anti-goals
- Blocking a real in-scope fix because it lands in a file the plan did not list.
- Reviewers re-litigating the feature itself under a "scope" label.

## Approaches
- **A. Scope as a review check (picked).** The brief names the feature and its neighbours; reviewers
  and the advisor flag out-of-feature behaviour changes as `breaks:`; out-of-scope discoveries are
  Issues only. Catches side effects inside shared files; wording only.
- B. Allowed-paths fence enforced by a tool. Mechanical, but misses side effects inside allowed files,
  blocks legitimate fixes in new files, and is a gate change.
- C. A plus B as a warning. Extra tool to maintain for little gain over A.

## Design (where the wording goes)
1. **Task skill, Stage 0** (`skills/task/SKILL.md`): the framing states **Scope**: the feature (items)
   and **Must not change**: the existing behaviour next to it (named, not "everything else"). Passed
   verbatim into every agent brief.
2. **Finding triage** (`skills/task/SKILL.md`, `skills/task/finding-tags.md`): a change to behaviour
   outside the stated scope is `breaks:` (revert it in this PR). A defect or improvement noticed
   outside scope is `unrelated:` and goes to an Issue only. Changing how a gate, stage or process
   works is out of scope for any task that is not about that gate.
3. **Code review, reviewer b** (`skills/code-review/SKILL.md`): item (c) "behaviour the spec did not
   ask for" becomes `breaks:` when it changes existing behaviour outside the scope; it gets the Scope
   and Must-not-change lines as its spec when there is no change folder.
4. **harness:qa** (`agents/qa.md`): the regression checklist explicitly walks each Must-not-change
   item and reports it pass/fail.
5. **Advisor checkpoint 3** (`skills/task/SKILL.md`): adds "Does this change anything outside the
   stated scope, or behave differently for any Must-not-change item?"
6. **Fan-out lane briefs** (`skills/fanout/SKILL.md` §2): each brief carries the Scope and
   Must-not-change lines, plus "out-of-scope findings: Issue only; process or gate questions: ask the
   orchestrator, don't improvise."

## Decided
- In-scope review fixes need no extra approval (maintainer, 2026-12-21).
- Approach A (maintainer, 2026-12-21).
- A fix that needs a gate, stage or process change stops and asks the maintainer, even when it is a fix for
  a finding on the Scope (maintainer, 2026-12-21). The only sign-off on an in-scope fix.
- That stop also applies to a HIGH or Security-floor fix that changes a gate; asking does not defer the fix
  (maintainer, 2026-12-21). This is the one exception to "the existing rule wins".

## My calls (builder may revisit)
- ~~Security floor still applies to the PR's own diff.~~ Struck: see Amendments.
- Must-not-change lists the neighbouring behaviour a reviewer can actually check, a handful of lines,
  not an exhaustive inventory.

## Left to the builder
- Exact wording and placement in each file; keep each addition short.
- A test or audit check pinning the new wording (ties in with issue #11).
- This touches `skills/task/*`, `skills/code-review/*` and `agents/*`: a gate-change PR, maintainer merges.

## Amendments
- 2026-12-21 (checkpoint 2 advisor, after two review rounds flagged the same contradiction): the "My calls"
  bullet "Security floor still applies to the PR's own diff. A security hole found outside scope is an Issue"
  is struck. It narrowed the existing floor, which the PR's Must not change keeps. Now: the Security floor and
  the HIGH-finding loop-back apply unchanged; the Scope rule never narrows them. Also from review: siblings of
  the fixed pattern are in Scope; an Owner-approved gap widens Scope (Scope line updated); a fix that needs a
  gate change stops and asks the Owner; the PR body repeats the Scope lines; an advisor finding of an
  out-of-Scope change is a BLOCKER.
- 2026-12-21 (spiral breaker after review rounds 3-4; approved by the maintainer 2026-12-21): the specific exceptions (siblings, advisor floor
  exception, lane floor line) are replaced by one precedence line: where the Scope rule and an existing rule
  disagree (Security floor, HIGH loop-back, sibling search, gap:), the existing rule wins.
- 2026-12-21 (#19, #20): the route is for a *pre-existing* defect or an improvement noticed outside Scope, including one on a line the PR changes; a defect the PR introduces stays `breaks:`.
