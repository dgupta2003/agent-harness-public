---
name: batch-reassess
description: Run before starting a backlog batch. Triages new issues into a batch, regression-scans the last merge, re-confirms the target batch, rebuilds the tracker issue, then hands off to /harness:task.
---

Run this BEFORE starting a backlog batch. It keeps the batch plan honest: new issues get
accounted for, the last merge's fallout gets caught, and the batch you're about to start is
re-confirmed as still-coherent, so we clear the backlog without straying or shipping silent
side-effects.

Project facts: `harness-config get backlog.tracker` is the pinned tracker issue number (none set:
skip the tracker steps); `harness-config get backlog.blockerLabel` is the blocker label. Exit 3 from
`harness-config` means the project has no harness config: say so and stop; exit 2: report and stop.
The batch taxonomy (which `batch:*` labels exist, what roadmap they map to, where to place new
issues, where the regression scan looks) is in the `## Backlog batches` section of
`.claude/rules/task.md`. Read it first. Each open issue carries one `batch:*` label
(`batch:unscheduled` = not yet triaged); `gh issue list --label batch:<X> --state open` pulls a batch.

## Steps

1. **Pull the current open backlog.**
   `gh issue list --state open --limit 200 --json number,title,labels,milestone,createdAt`
   (The SessionStart banner also surfaces the open count. `gh issue view <tracker>` shows the tracker.)

2. **Find arrivals**: any OPEN issue with **`batch:unscheduled`** or **no `batch:*` label** at all
   (filed since the last reassess, including follow-ups our own pipeline filed). List them.

   Before triaging, read `.out-of-scope/*.md` (if the folder exists) and match arrivals **by concept,
   not keyword**. A match gets surfaced to the user with the recorded reason ("we ruled this out
   before because …; still true?") instead of being re-triaged from scratch.

3. **Triage each arrival into a batch**: swap its label to the right one
   (`gh issue edit <n> --remove-label batch:unscheduled --add-label batch:X`). Keep the milestone in
   sync when one fits. If an arrival doesn't fit any existing batch, create a new `batch:<surface>`
   label (+ a matching section in the tracker issue). Batches map ~1:1 to roadmap milestones; keep
   that alignment so there is one mental model, not two.

4. **Regression scan of the last merged batch.** Did it spawn follow-ups (check its entry in the
   context log and the status fragment, and any new issues filed by harness:docs at Stage 5)? Did it
   reopen anything? Skim the known-issues fragment for a new gotcha (`.claude/rules/task.md` names the
   files). Anything found → file/triage it (step 3) so it's not silently lost.

5. **Re-confirm the target batch is still coherent.** A prior batch may have obsoleted or
   partly-fixed an item: close it (`gh issue close <n> --reason ...`) or move its label. Confirm the
   batch's issues still describe real, current work before building on them. When the user **rejects
   an enhancement** (not a bug, and not "already built"), record it in `.out-of-scope/<concept>.md`
   (create the folder lazily): a `# Concept` heading, a paragraph on why it is out of scope (a
   durable reason, not "too busy"), and a **Prior requests** list of issue links. Append to an
   existing file for the same concept, then close the issue `--reason "not planned"` with a comment
   linking the file.

6. **Regenerate the tracker body** so the tracker issue reflects the live labels (never hand-tick
   items): `gh issue list --state open --label batch:<X>` per batch → rebuild the checklist sections →
   `gh issue edit <tracker> --body-file <file>`.

7. **Report the delta**: new issues triaged, anything closed/moved, regressions found. Then name the
   batch to start and hand off to **`/harness:task <branch> <issue numbers>`**.

Keep it to a handful of `gh` calls. This is a guardrail, not a project; don't over-run it. Risk-path
issues (the area labels `.claude/rules/task.md` names) still carry the hard-confirm gates once inside
`/harness:task`.
