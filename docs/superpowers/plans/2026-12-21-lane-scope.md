# Keep Each Task to Its Feature Implementation Plan

> Superseded in detail by the spec's Decided and Amendments sections and by `tests/skill-wording.test.mjs`;
> the steps below are the original plan, kept as written.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "Scope" and "Must not change" part of every `/harness:task` run, and make out-of-scope behaviour changes a `breaks:` finding that reviewers, QA and the advisor check.

**Architecture:** Wording only, in the task skill, finding tags, code-review skill, QA agent and fan-out skill. One new test file pins the wording so it can't silently drift (part of #11).

**Tech Stack:** Markdown skill/agent files; `node --test` (ESM, `node:test`, `node:assert`).

**Spec:** `docs/superpowers/specs/2026-12-21-lane-scope-design.md`

## Global Constraints
- No new tool, no path fence, no sign-off step for in-scope review fixes.
- The two lines are named exactly **Scope** and **Must not change**.
- Out-of-scope behaviour change = `breaks:` (revert in this PR); out-of-scope discovery = `unrelated:` (Issue only).
- Changing how a gate, stage or process works is out of scope unless the task is about that gate.
- The Security floor and HIGH loop-back apply unchanged (spec Amendments, 2026-12-21).
- No project literals in plugin files (CI greps). Keep each addition short; no line over ~110 columns.
- Gate-change PR (`skills/task/*`, `skills/code-review/*`, `agents/*`): maintainer merges.

## Review Focus
1. A real in-scope fix that lands in a file the plan didn't list: wording must not make reviewers call it out of scope.
2. A task with no Must-not-change items named (tiny fix): framing says "none beyond the diff", reviewers don't invent a list.
3. Security floor vs out-of-scope: a HIGH hole found outside Scope must still reach the Owner, not be dropped as `unrelated:`.
4. Off-risk-path combined QA+ops run: QA still walks Must-not-change.
5. Existing tag rules (`gap:` only for a real uncovered case; PM only raises severity) stay intact.

---

### Task 1: Pin the wording with a failing test

**Files:**
- Create: `tests/skill-wording.test.mjs`

**Interfaces:**
- Produces: assertions Task 2 must satisfy.

- [ ] **Step 1: Write the failing test** `tests/skill-wording.test.mjs` (as shipped it has more tests than listed here, added in review rounds; the file is the source of truth), reading each file with `readFileSync` from `plugins/harness/`:
  - `skills/task/SKILL.md` Stage 0 section (text between `## Stage 0` and `## Stage 1`) matches `/\*\*Scope\*\*/` and `/\*\*Must not change\*\*/`.
  - `skills/task/SKILL.md` checkpoint 3 question matches `/outside the stated Scope/` and `/Must not change/`.
  - `skills/task/finding-tags.md` matches `/outside (the )?Scope.*breaks/s` and `/gate, stage or process/`.
  - `skills/code-review/SKILL.md` reviewer b line matches `/Must not change/` and `/breaks:/`.
  - `agents/qa.md` matches `/Must not change/`.
  - `skills/fanout/SKILL.md` §2 matches `/Scope/`, `/Must not change/` and `/ask the orchestrator/`.
  - Regression pins: `finding-tags.md` still matches `/gap:. is for a real uncovered case/` and `/may only raise severity/`.
- [ ] **Step 2: Run** `harness-test-lock node --test tests/skill-wording.test.mjs`. Expected: FAIL on every new assertion, PASS on the two regression pins.
- [ ] **Step 3: Commit** the test alone (red commit).

### Task 2: Add the wording

**Files:**
- Modify: `plugins/harness/skills/task/SKILL.md` (Stage 0 framing line ~181; checkpoint 3 question ~154)
- Modify: `plugins/harness/skills/task/finding-tags.md` (new bullet under the table)
- Modify: `plugins/harness/skills/code-review/SKILL.md` (reviewer b, item (c))
- Modify: `plugins/harness/agents/qa.md` (regression bullet ~33)
- Modify: `plugins/harness/skills/fanout/SKILL.md` (§2 brief bullet ~35)

**Interfaces:**
- Consumes: Task 1's assertions.

- [ ] **Step 1: Stage 0.** After "state the goal, success criteria, branch name, and file scope", add: state **Scope** (the feature and its items) and **Must not change** (the existing behaviour next to it a reviewer can check; "none beyond the diff" for a tiny fix), and pass both lines verbatim into every agent brief.
- [ ] **Step 2: Checkpoint 3.** Append to the question: "Does this change anything outside the stated Scope, or behave differently for any Must not change item?"
- [ ] **Step 3: finding-tags.md.** New bullet: a change to behaviour outside the stated Scope is `breaks:` (revert it in this PR), even when it looks like an improvement; something noticed outside Scope is `unrelated:` (Issue only); changing how a gate, stage or process works is outside Scope unless the task is about that gate. A fix for an in-scope finding is in Scope wherever it lands. The Security floor and HIGH loop-back apply unchanged (spec Amendments, 2026-12-21).
- [ ] **Step 4: Reviewer b.** In item (c): "behaviour the spec did not ask for (`breaks:` when it changes existing behaviour outside Scope or any Must not change item)"; and when there is no change folder, use the PR's Scope and Must not change lines as the spec.
- [ ] **Step 5: qa.md.** Add a bullet: walk each Must not change item from the brief and report it pass/fail in the checklist.
- [ ] **Step 6: fanout §2.** Extend the brief bullet: every lane brief carries the Scope and Must not change lines; out-of-scope findings are Issues only; process or gate questions: ask the orchestrator, don't improvise.
- [ ] **Step 7: Run** `harness-test-lock node --test tests/*.test.mjs`, every `plugins/harness/bin/* --self-check`, `claude plugin validate plugins/harness`. Expected: all pass.
- [ ] **Step 8: Commit** the wording (green commit).
