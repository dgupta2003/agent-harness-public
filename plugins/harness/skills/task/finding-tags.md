# Review findings

Reviewers tag each finding. The PM (the `/harness:task` orchestrator) applies the rule.

| Tag | Meaning | Becomes |
| --- | --- | --- |
| `breaks: <ID or invariant or CLAUDE.md #n>` | The diff violates the contract | Fix in this PR (loop back) |
| `gap: <new scenario>` | Same feature, a case the proposal didn't cover | An **Amendments** row plus a one-line Owner call: add it now (a new scenario ID), or defer it, which **files one Issue** linked from the row |
| `unrelated:` | A real defect outside this change's scope | An Issue (`harness:docs` files it) |
| `nit:` | Polish | One line in the PR body's **Polish** section; no issue |

- **`gap:` is for a real uncovered case.** Something a reviewer judges fine is not a finding (in QA,
  a Pass row).
- **Untagged = breaks.** An untagged finding counts as `breaks` until it is triaged; a missing tag never drops a finding.
- **Security floor.** A HIGH security finding, or any real finding on a risk path (`harness-is-risk-path`) or a security-floor path named in the project's `.claude/rules/security.md`, is `breaks` whatever its tag: fixed in the PR, never a `nit:`, deferred only by the Owner.
- **Scope.** A change to behaviour outside the stated Scope is `breaks:` (revert it in this PR), even when it
  looks like an improvement; so is a different result for any Must not change item. A fix for a finding on the
  Scope is in Scope wherever it lands, and so are the siblings of the fixed pattern that the sibling search (developer
  or QA) turns up. An Owner-approved `gap:` (its Amendments row) widens Scope: update the Scope line in the PR body
  and in every later brief. Any other defect in code this PR does not change is `unrelated:`: an Issue, never a
  fix here (Stages 2-4 and the PM raise it; `/harness:code-review` drops it). Changing how a gate, stage or
  process works is outside Scope unless the task is about that gate; if this task's own fix needs a gate change,
  stop and ask the Owner (a fan-out lane asks the orchestrator). This rule never lowers the Security floor above
  or the HIGH-finding loop-back: those apply as written.
- **The PM may only raise severity.** If the PM thinks a reviewer's `breaks` is really a `gap` or a `nit`, disputes go to the Owner.
