# Review findings

Reviewers tag each finding. The PM (the `/harness:task` orchestrator) applies the rule.

| Tag | Meaning | Becomes |
| --- | --- | --- |
| `breaks: <ID or invariant or CLAUDE.md #n>` | The diff violates the contract | Fix in this PR (loop back) |
| `gap: <new scenario>` | Same feature, a case the proposal didn't cover | An **Amendments** row plus a one-line Owner call: add it now (a new scenario ID), or defer it, which **files one Issue** linked from the row |
| `unrelated:` | A real pre-existing defect or improvement outside this change's scope | An Issue (`harness:docs` files it) |
| `nit:` | Polish, including polish outside Scope | One line in the PR body's **Polish** section; no issue |

- **`gap:` is for a real uncovered case.** Something a reviewer judges fine is not a finding (in QA,
  a Pass row).
- **Untagged = breaks.** An untagged finding counts as `breaks` until it is triaged; a missing tag never drops a finding.
- **Security floor.** A HIGH security finding, or any real finding on a risk path (`harness-is-risk-path`) or a security-floor path named in the project's `.claude/rules/security.md`, is `breaks` whatever its tag: fixed in the PR, never a `nit:`, deferred only by the Owner.
- **Scope.** A change to behaviour outside the stated Scope, or a different result for any Must not change
  item, is `breaks:` (revert it in this PR), even when it looks like an improvement. A fix for a finding on
  the Scope is in Scope wherever it lands, and an Owner-approved `gap:` widens Scope (update the Scope line in
  the PR body and in every later brief). Any other pre-existing defect or improvement noticed outside Scope,
  including one on a line this PR changes, is `unrelated:`: an Issue, never a fix here (Stages 2-4 and the PM
  raise it; `/harness:code-review` drops it). Polish outside Scope is `nit:`, not `unrelated:`. A pre-existing
  defect inside Scope (one the Scope line covers) on a line this PR changes is `breaks:`: fixed in this PR
  (Stages 2-4 and the PM raise it; `/harness:code-review` drops it). Changing how a gate, stage or process
  works is outside Scope unless the task is about that gate: stop and ask the Owner, even when it is a fix for
  a finding on the Scope or a HIGH or Security-floor fix (asking does not defer the fix: it is still made in
  this PR; a fan-out lane asks the orchestrator). Where this rule and an existing rule disagree (Security
  floor, HIGH loop-back, sibling search, `gap:`), the existing rule wins, except the gate stop above.
- **The PM may only raise severity.** If the PM thinks a reviewer's `breaks` is really a `gap` or a `nit`, disputes go to the Owner.
