---
name: code-review
description: Code review a pull request with three parallel reviewers (bugs + history, spec fidelity, code comments + CLAUDE.md) and post the result as the code-review stage marker. Stage 1.5 of /harness:task. Needs a PR number/URL, dev=<sonnet|opus>, and the gh CLI.
argument-hint: <PR> dev=<sonnet|opus>
allowed-tools: Bash(gh issue view:*), Bash(gh search:*), Bash(gh issue list:*), Bash(gh pr comment:*), Bash(gh pr diff:*), Bash(gh pr view:*), Bash(gh pr list:*), Bash(harness-config:*), Bash(harness-marker:*)
---

<!--
Derived from the official claude-plugins-official/code-review command (Apache-2.0; see
docs/LINEAGE.md). Diverged on purpose: do not re-sync. Three reviewers, no eligibility or scoring
steps; the bug reviewer is promoted to Opus when the developer ran on Sonnet.
-->

Provide a code review for the given pull request: `$ARGUMENTS`.

To do this, follow these steps precisely:

1. Run `harness-config get markerPrefix` (call it `<mp>`; exit 3 means the project has no harness config: say so and stop; exit 2: report and stop) and `harness-config get repo`. Run `gh pr view <PR> --json number,body,headRefOid` and `gh pr diff <PR>`. Parse `dev=` (`sonnet` or `opus`, the model the developer ran on) from the arguments.
2. Launch 3 parallel agents to independently code review the change. Each returns a list of issues and the reason each issue was flagged (eg. CLAUDE.md adherence, bug, historical git context, spec fidelity). Give every agent these three lines verbatim:
   - Start every finding with one tag, `breaks:`, `gap:`, `unrelated:` or `nit:` (rules: `$(harness-config plugin-root)/skills/task/finding-tags.md`).
   - Read-only. Never `git checkout`, `switch`, `stash` or `reset`; use `git show <sha>:<path>`, `git diff`, `gh pr diff`.
   - Merge policy is not a review finding: whether a file is a gate change, maintainer-merged or self-mergeable is decided only by the orchestrator, from the project's own CLAUDE.md/AGENTS.md merge rule. Never report or classify it. This does not cover a diff that changes how a gate, stage or process works: report that under finding-tags.md's Scope rule.

   The three reviewers:
   a. **Reviewer a: bugs + history.** Dispatch with `model: "opus"` when `dev=sonnet` or `dev=` is missing; otherwise `model: "sonnet"`. Read the diff, then the `git blame` and `git log` of the changed lines, and the prior PRs that touched these files (`gh pr list --search <path> --state merged`) with their comments. This history half is mandatory: if you skip it the review is incomplete. Say which commits and PRs you read. For every raw or unfiltered read the diff adds or touches, trace the rows by caller into each imported helper (1-2 hops), not by grepping the field name per file. Report bugs in the changed lines, including ones that only show in light of that history or a prior review comment. Focus on real bugs, not nitpicks.
   b. **Reviewer b: spec fidelity.** `model: "sonnet"`. Find the originating spec. If the PR names or adds a change folder `specs/changes/<dir>/`, read its `proposal.md` (Scenarios, Out of scope, Amendments) as the primary spec and quote the scenario ID for each finding. Otherwise use the issues in the PR body's `Closes #N` lines (`gh issue view N --json title,body,comments`: body and comments), plus any `specs/*.md` the PR or issue names. Report, quoting the spec line for each: (a) requirements missing or only partly implemented; (b) requirements that look implemented but wrongly, including every entry point the requirement covers, not just the one the diff touched (e.g. a validation added to the UI but not to the public API route); (c) behaviour the spec did not ask for (`breaks:` when it changes existing behaviour outside the PR's Scope or any Must not change item). Check the Scope and Must not change lines in the PR body in addition to the proposal or issue; with neither, they are the spec. "None beyond the diff" means nothing to walk: don't invent items. If no spec exists and the PR body has no Scope line, return "no spec available" and nothing else.
   c. **Reviewer c: code comments + CLAUDE.md.** `model: "sonnet"`. Read the code comments in the modified files and make sure the changes comply with any guidance in them. Also audit the changes against the root CLAUDE.md (or AGENTS.md) and any CLAUDE.md in a directory the PR modifies. CLAUDE.md is guidance for Claude as it writes code, so not every instruction applies during code review. The merge-policy rules in CLAUDE.md (which files are gate changes or maintainer-merged, who merges) are not audited here and not reported; a diff that changes them is still reported under finding-tags.md's Scope rule.
3. Drop any finding that matches the false-positive list below. An untagged finding counts as `breaks:`. `/harness:code-review` does not emit `unrelated:`: pre-existing and out-of-diff defects and non-polish out-of-Scope improvements are dropped here and surface from Stages 2–4 instead, routed by finding-tags.md (`unrelated:`, or `breaks:` for a pre-existing defect inside Scope on a changed line). A `gap:` finding is kept when it is a real case of this feature that the proposal's Scenarios don't cover.
4. Finally, post the comment with `harness-marker <PR> code-review --body-file /dev/stdin` and a
   heredoc with a quoted delimiter (`<<'EOF'`: review bodies are full of backticks, which an unquoted
   heredoc would run). Pass the PR `number` (from step 1's `gh pr view`), not a URL. The body has no
   marker line: `harness-marker` refuses a body containing
   `<!-- <mp>:` and adds the marker as the first line itself. When writing your comment, keep in
   mind to:
   a. Keep your output brief
   b. Avoid emojis
   c. Link and cite relevant code, files, and URLs
   d. Start each issue with its tag (`breaks:`, `gap:`, `unrelated:` or `nit:`)

Examples of false positives, for steps 2 and 3:

- Pre-existing issues
- Something that looks like a bug but is not actually a bug
- Pedantic nitpicks that a senior engineer wouldn't call out
- Issues that a linter, typechecker, or compiler would catch (eg. missing or incorrect imports, type errors, broken tests, formatting issues, pedantic style issues like newlines). No need to run these build steps yourself -- it is safe to assume that they will be run separately as part of CI.
- General code quality issues (eg. lack of test coverage, general security issues, poor documentation), unless explicitly required in CLAUDE.md (this never applies to a `gap:` issue: a case the proposal's Scenarios miss is not "lack of test coverage")
- Issues that are called out in CLAUDE.md, but explicitly silenced in the code (eg. due to a lint ignore comment)
- Changes in functionality that are likely intentional or are directly related to the broader change
- Real issues, but on lines that the user did not modify in their pull request

Notes:

- Do not check build signal or attempt to build or typecheck the app. These will run separately, and are not relevant to your code review.
- Use `gh` to interact with Github (eg. to fetch a pull request, or to create inline comments), rather than web fetch
- Make a todo list first
- You must cite and link each bug (eg. if referring to a CLAUDE.md, you must link it)
- For your final comment, follow the following format precisely (assuming for this example that you
  found 3 issues; the body only, `harness-marker` adds the marker line):

---

### Code review

Found 3 issues:

1. breaks: CLAUDE.md #n — <brief description of bug> (CLAUDE.md says "<...>")

<link to file and line with full sha1 + line range for context, note that you MUST provide the full sha and not use bash here, eg. https://github.com/anthropics/claude-code/blob/1d54823877c4de72b2316a64032a54afc404e619/README.md#L13-L17>

2. breaks: <scenario ID or invariant> — <brief description of bug> (some/other/CLAUDE.md says "<...>")

<link to file and line with full sha1 + line range for context>

3. gap: <case the scenarios miss> — <brief description> (due to <file and code snippet>)

<link to file and line with full sha1 + line range for context>

History read: <commits and PRs reviewer a read>

🤖 Generated with [Claude Code](https://claude.ai/code)

<sub>- If this code review was useful, please react with 👍. Otherwise, react with 👎.</sub>

---

- Or, if you found no issues:

---

### Code review

No issues found. Checked for bugs and CLAUDE.md compliance.

History read: <commits and PRs reviewer a read>

🤖 Generated with [Claude Code](https://claude.ai/code)

- When linking to code, follow the following format precisely, otherwise the Markdown preview won't render correctly: https://github.com/anthropics/claude-cli-internal/blob/c21d3c10bc8e898b7ac1a2d745bdc9bc4e423afe/package.json#L10-L15
  - Requires full git sha
  - You must provide the full sha. Commands like `https://github.com/owner/repo/blob/$(git rev-parse HEAD)/foo/bar` will not work, since your comment will be directly rendered in Markdown.
  - Repo name must match the repo you're code reviewing (`harness-config get repo`)
  - # sign after the file name
  - Line range format is L[start]-L[end]
  - Provide at least 1 line of context before and after, centered on the line you are commenting about (eg. if you are commenting about lines 5-6, you should link to `L4-7`)
