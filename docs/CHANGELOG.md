# Changelog

## 0.6.0 — 2026-12-21
Fixes from a real-project trial of 0.5.8, and first-run fixes for new adopters.

**Breaking: `.claude/harness.json` is now strict.**
- `harness-config`: an unknown or misspelled key now makes the config invalid (exit 2), with the closest known
  key suggested: `unknown key mergegate (did you mean mergeGate?)`. Before, a typo was silently ignored, so
  `"mergegate": {"enabled": true}` left the merge gate off. Editor and comment keys (`$schema`, `//`) count as
  unknown too. (#10)
- `harness-config`: every key has a type, and a wrong-typed value is invalid (exit 2), including `null`. Before,
  `mergeGate.enabled: "yes"` loaded and left the gate off. (#10)
- Invalid config fails closed as before: blocking hooks exit 2 with the message; nudge hooks warn.

**New**
- `harness-config doctor`: one `ok` / `warn` / `fail` line per setup check (config, required keys, `repo`, the
  risk-path list, the `guardWrite.steer` files, `gh` sign-in, `minVersion`, a vendored `scripts/harness/` that drifted
  from the plugin); exits non-zero on any `fail`. Bare `harness-config` and `--help` print the subcommands. (#10)
- Session banner: warns when the merge gate is on and `repo` is empty (every merge would be refused). (#9)
- `harness-worktree-gc --apply --quiet` (SessionStart): prints one line,
  `harness gc: removed N worktree(s), M branch(es)`, when it removed, pruned or deleted anything; silent
  otherwise. This replaces the old quiet output (a `removed <name> (<branch>)` line per worktree,
  `deleted local branch` / `deleted origin/…` lines and `removed N; free disk: X GB`), which only appeared when a worktree was removed; the new line also appears when only
  stale entries were pruned or a branch was deleted. Its non-quiet `removed N` also counts pruned stale entries. (#9)

**Fixes**
- `harness-lane`: for npm, whether the main checkout's `node_modules` is current is decided by comparing
  `package-lock.json` with `node_modules/.package-lock.json`, not by file times. A branch switch that rewrote the
  lockfile no longer forces a full `npm ci`. A missing or unreadable install record still means install; pnpm,
  yarn and v1 npm lockfiles keep the time rule. (#8)
- Session banner "last done": an escaped `\|` or a `|` inside backticks no longer cuts the cell; long cells end
  with `…`; parse input is capped so a huge row cannot stall SessionStart. (#9)
- `harness-worktree-gc`: `git worktree prune` runs even if counting worktrees fails. (#9)
- `examples/.claude/settings.json`: the tripwire hook runs only when `scripts/harness/harness-tripwire` exists,
  so a project that skipped vendoring gets no module-not-found error each session. (#9)

**Skills and agents** (#7)
- `/harness:code-review` posts through `harness-marker --body-file`; its templates no longer carry the marker
  line (which `harness-marker` refused).
- Sibling search: trace every raw or unfiltered read by caller into imported helpers (1–2 hops), not by grepping
  the field name per file (developer exit criteria, QA, the task skill, code-review reviewer a).
- Code-review reviewer a: the git-history and prior-PR-comments half is mandatory.
- `harness:qa`: `gap:` only for a real uncovered case.
- Task skill: the security baseline diffs `origin/<trunk>...<branch>` in a subagent instead of the built-in
  `/security-review` (which diffs against the default branch); Stage 5 docs commits and doc-only advisor fixes
  go out in one final push; on a non-default trunk, close the issue by hand after the merge.
- `harness:docs`: works only in the lane worktree, edits the context log with the Edit tool and always runs
  `harness-gen-context` after.

**Upgrading**
- After `claude plugin update`, run `harness-config doctor` in each project, from a Claude Code session (the
  plugin's `bin/` is on the Bash tool's PATH there, not in a plain terminal). Remove or fix any key it reports
  as unknown or wrongly typed; until then the harness fails closed there.
- Projects that vendor `scripts/harness/` (the pre-push gate): re-copy the plugin's `bin/*` and
  `package.json` (`doctor` prints the exact `cp` command when the copy has drifted). An older vendored copy still accepts keys and values the plugin now
  rejects, so the pre-push gate and the plugin would disagree.
- Projects that copied the example tripwire hook: replace its command with the one in
  `examples/.claude/settings.json`.
- Anything that parsed `harness-worktree-gc --quiet` output: the line format changed (see New).

## 0.5.8 — 2026-12-20
- `harness-test-lock`: two runs could hold the lock at once on Ubuntu 26.04 (#5). Its `mkdir` (uutils coreutils
  0.10) stats and then creates, so when two runs race, both succeed; the lock relied on `mkdir` alone. The pid file
  is now the lock, created with bash noclobber (`O_EXCL`); the directory is only its container. A lock directory
  with no pid file is now free rather than held; an empty pid file older than 60 s is stale, as before. New test:
  a stat-then-mkdir `mkdir` on `PATH` must still serialize two runs.
- `harness-test-lock`: a lock path that is a file or a dangling symlink now exits 73 at once, instead of waiting.
- Upgrading: while a 0.5.7 and a 0.5.8 run share a machine, a 0.5.8 run can take the lock in the microseconds
  between a 0.5.7 run's `mkdir` and its pid write (the old race); it goes away once every caller is on 0.5.8.

## 0.5.7 — 2026-12-19
Config validation (from the security review of a project's 0.5.6 upgrade).
- `harness-config`: `advisor.since` and `benchmark.since` must be a real calendar date `YYYY-MM-DD` or `""`, and
  `advisor` / `benchmark` must be objects; anything else makes the config invalid, so every caller exits 2. Before,
  a non-date string or number (`"never"`, `"9999"`) made `harness-spec-advisor-check` exempt every spec (string
  compare, fails open), as did `benchmark.since: null`, and `"benchmark": [1]` switched the benchmark rule off.
  (`2026-02-31` and `advisor.since: null` did no harm, but are now refused too.)
- `harness-config`: `repo` from the git origin is parsed with an allow-list grammar and needs GitHub:
  - http(s): `[user[:token]@]github.com[:port]/owner/name`; git://: `github.com[:port]/owner/name`, no user;
  - ssh (`ssh://` or scp-like `user@host:`): `[user@]` and `github.com`, `ssh.github.com` (port 443) or an
    `~/.ssh/config` alias named `github.com-<word>` (no dots; trusted by name, not by where it resolves);
  - owner/name of `[\w.-]`, not dot-only and not `.git`; never `%` anywhere (git percent-decodes ssh:// and git://
    URLs before finding the host, so `ssh://evil:%2F@github.com/o/r` goes to `evil`) and no password in ssh forms
    (git takes `evil` as the host of `evil:x@github.com:o/r`).
  Anything else (another host, GitHub Enterprise, another alias, `https://evil.com#@github.com/o/r`, …) gives `''`,
  and the merge gate refuses every merge until `repo` is set explicitly. A test checks every accepted ssh origin
  against the destination git really hands to ssh. New export `repoFromUrl`.
  After upgrading, in each project with no `repo` key, run `harness-config get repo`: empty output means the gate
  will refuse merges. Set `"repo": "owner/name"` in `.claude/harness.json`, or move a token out of the origin URL into
  a credential helper. (Run it after the upgrade: 0.5.6 still prints a name for hosts 0.5.7 refuses.)

## 0.5.6 — 2026-12-18
Gate hardening.
- `merge-gate`: a merging command that also runs `cd`/`pushd`/`popd` (even quoted or escaped, as in `bash -c "cd …"` or `"cd"`), `env -C`/`--chdir`,
  or sets `GIT_DIR`/`GIT_WORK_TREE`/`--git-dir`/`--work-tree` is refused, and so is `gh pr merge` with no PR number.
  The PR is read from the shell's cwd in the hook payload, where gh merges.
- `merge-gate`: the merge must be its own command, `gh pr merge <N> [flags]` with no prefix and nothing around it;
  the repo gh will merge in (`gh repo view` in the shell's cwd) must equal the configured `repo`; no repo fails closed.
- `merge-gate` (review round): every `-R`/`--repo` spelling, any shell expansion outside single quotes
  (`{a,b}`, `$VAR`, `$(…)`, backticks, globs, `~`) and any backslash are refused; `#` cannot hide a trailing
  command; a `--subject` mentioning `cd` passes; the risk list is read from the project even when the shell's
  cwd is a lane. Contract §3a in `plugins/harness/README.md` lists the merge rules.
- `harness-config`: `repo` is parsed from any GitHub origin form (`ssh://`, host aliases, `user@`, trailing `/`).
- `guard-write`: the risk list and steer files are also blocked in nested checkouts (lanes).
- `merge-gate`: markers count only from comments by OWNER, MEMBER or COLLABORATOR authors.
- `guard-write`: also hard-blocks `.claude/settings*.json`, `.githooks/*`, `.git`, `.git/*`, `.gitmodules`, the `riskPaths` file and the
  steer files; every hard block ignores letter case.

## 0.5.5 — 2026-12-18
First public release. The plugin was built and piloted privately (0.1–0.5.5) before this repo existed;
this entry summarizes what it ships.
- Agents: `harness:developer`, `harness:security`, `harness:qa`, `harness:ops`, `harness:docs`.
- Skills: `/harness:task` (gated multi-agent pipeline), `/harness:code-review`, `/harness:fanout`,
  `/harness:batch-reassess`, `/harness:benchmark`, `/harness:visual-pass`, `/harness:sync-context`,
  `/harness:handoff`, `/harness:grilling`, `/harness:grill-with-docs`, `/harness:domain-modeling`, `/harness:wizard`.
- Hooks: session banner, workflow router, guard-write, merge gate, secret scan, context regen, retro nudge,
  cost tracker.
- `bin/` tools: config reader, risk-path matcher, PR stage markers, spec/scenario checks, audit + audit gate,
  cost report, docs-only detector, lanes (worktrees), worktree GC, test lock, tripwire.
- Per-project policy from `.claude/harness.json`, `.claude/rules/*.md` and a risk-path list (see `examples/`).
