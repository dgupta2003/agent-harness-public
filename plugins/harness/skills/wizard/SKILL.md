---
name: wizard
description: Generate an interactive bash wizard that walks a human through steps only they can perform. Use when provisioning infrastructure, setting up credentials or deploy-platform secrets, walking an unfamiliar third-party dashboard, or running a one-off migration or prod cutover. Don't invoke this for steps the agent can perform itself.
---

<!-- Vendored + adapted from mattpocock/skills (MIT) engineering/wizard. Library in template.sh is upstream-verbatim. See LICENSES/ and docs/LINEAGE.md. -->

# Wizard

A **wizard** is a bash script that walks a human, step by step, through a manual procedure that's tedious to do by hand and tedious to re-explain to an AI every time. It opens each URL, says exactly what to click and copy, captures the values, writes them where they belong, confirms at every stage, and shows how many stages are left.

The UX is already solved by [template.sh](template.sh): stage-by-stage progress, confirmation gates, cross-platform URL opening, hidden secret entry, idempotent `.env` upserts, `gh secret`/`gh variable` writes, and a closing summary. **Your job is only to scope the procedure and author its stages.** The library above the `STAGES` marker is identical in every wizard: never hand-edit it.

A wizard is ephemeral by default: built for one run, saved to the scratchpad or a gitignored folder, deleted when the job's done. Commit it (where the project's rules say) only when the user wants a repeatable path.

## Project specifics

Read `## Wizard` in `.claude/rules/ops.md` first: where the project's secrets live and how they are
set, which environments exist and which to run first, the guarded scripts to prefer for prod writes,
and the runbooks that are the source of truth for the steps. Generic rules that always hold:

- **Prod writes are one-way doors.** Gate each with `confirm`, and prefer scripts that already carry their own guard. The wizard sequences them; it never bypasses their guards.
- **Never write a service-account key or prod credential into the repo.** Point `ENV_FILE` outside the repo (scratchpad) for any temporary cred file, and add a closing stage that deletes it.
- Existing runbooks are the source of truth for the steps. Read them first; the wizard drives them, it doesn't restate them differently.

## Process

### 1. Scope the procedure

Work out every manual step the human must take and every value captured along the way. Read the repo first, don't ask cold:

- For setup: the deploy config (every secret reference is a value the wizard must produce), `.env*.example`, `.github/workflows/*`, the runbooks, and the files the rules file names.
- For a migration or cutover: the current state, the target state, and the irreversible actions between them (the rules file may name a master-plan issue).

Then show the user the ordered list of stages and the values each produces, and confirm: they may add, drop, or reorder.

**Done when:** every stage is named in order, and for each captured value you know (a) where the human gets it, (b) where it's written (a secret store, a scratch env file, a GitHub secret, or nowhere; some stages are pure actions), and (c) whether it's secret (hidden entry) or public.

### 2. Map each stage's journey

For each stage, write the precise path a human follows: which URL, what to do there, where a value is shown, which variable it fills. Where you don't know the current UI or exact command, say so and check the docs or ask: never invent steps.

**Done when:** every stage traces to concrete instructions a stranger could follow.

### 3. Author the wizard

Copy `$(harness-config plugin-root)/skills/wizard/template.sh` to the target path. Replace the example stage with one `stage` per step, in dependency order. Use the library helpers: `stage`, `say`/`step`, `open_url`, `ask`/`ask_secret`, `write_env`, `set_secret`/`set_var`, `pause`/`confirm`. Set `TOTAL_STAGES` to the number of stages you wrote.

Open the URL before asking for its value, use `ask_secret` for anything secret, and `confirm` before any irreversible action. Keep a stage to one focused task.

### 4. Verify and hand off

- `bash -n <script>`; run `shellcheck` if available. `chmod +x <script>`.
- Don't run it end-to-end yourself: it opens browsers and blocks on human input. Trace it statically: every value from step 1 is captured and lands where step 1 said.
- Tell the user how to run it (a `bash` code block).
