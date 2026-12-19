---
name: sync-context
description: Sync the project's context log (.context.md or the configured contextSource) after approved changes and regenerate its fragments.
---

Sync the project context log. The log is `harness-config get contextSource`; its generated
fragments live in `harness-config get contextDir` (call it `<contextDir>`). Exit 3 from
`harness-config` means the project has no harness config: say so and stop; exit 2: report and stop.

## Step 1 — Load context (do this first, every time)

Read `<contextDir>/INDEX.md`, then open only the fragment(s) you need (e.g. the status fragment,
or a specific phase fragment). Reserve a full read of the context log for when you are *editing* it
in Step 2. If `<contextDir>` is missing, run `harness-gen-context` to (re)generate it, or fall back to
reading the context log.

Then confirm in one sentence: what phase the project is on and what was last completed.

## Step 2 — After approved changes, update the context log

Update the file to reflect completed work. Follow the existing format exactly: the sections and
their format are listed in `.claude/rules/docs.md` (`## Context log format`). Without a rules file,
mirror the latest entry's structure (`<contextDir>/TEMPLATE.md` if present).

- add the completed work to the status table, a new entry section (problem, solution, new/modified
  files, gotchas), rows for new key files and routes, and new gotchas under the known-issues section
  (remove or annotate resolved ones)
- never append to a section the rules file marks frozen; new manual work is a GitHub Issue

Keep entries concise. Use the same tone and formatting as existing entries.

## Step 3 — Regenerate the context fragments

After editing the context log, run `harness-gen-context` so the `<contextDir>` fragments + INDEX
stay in sync with the canonical file. The context log is the single source of truth; the fragments
are generated: never edit them by hand.
