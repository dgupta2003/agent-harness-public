# Changelog

## 0.10.0 — unreleased
A session-size rule: long sessions hand over to a new one before their context runs out.

- `/harness:handoff` has a "Session size" section. From 80% context a session starts no new task, stage or lane and
  writes its handoff; by 85% the work continues in a new session. It gives the steps for a child session, the
  orchestrator and a subagent, and how to measure in the desktop app and in a terminal. `/harness:task` and
  `/harness:fanout` point to it.
- New `session-size` hook (PostToolUse) reminds Claude at 80% and at 85% of the model's context window. It needs
  Claude Code 2.1.345 or later, where hook input carries the window size; older versions get no reminder. It never
  blocks a call.
- Known limit: the hook cannot see where a session auto-compacts. A session that compacts below 80% of the model's
  window (by default near 400K tokens on 1M-token models) gets no reminder, so the rule tells sessions to measure. On a
  200K window with auto-compact on, compaction probably comes just before the 85% reminder, so expect only the 80% one. (#93)

**Upgrading**
- Set your marketplace `ref` to `v0.10.0`, update the plugin, then run `/reload-plugins` or start a new session.
- The reminder needs Claude Code 2.1.345 or later; everything else works from 2.1.295.
- Projects that vendor `scripts/harness/` have nothing to re-copy: no `bin/*` changed.

## 0.9.0 — 2026-12-24
Gates that fail closed, one escape format across the tools, hardened example settings, and fixes from an
external review and the wave that followed it.

**Breaking: the write and merge gates now fail closed.**
- `guard-write` and `merge-gate` block the tool call when they hang, crash or exit with any status other than
  0 or 2 (`"onFailure": "block"` in `hooks.json`). Timeouts: `guard-write` 15 s, `merge-gate` 60 s. Before, a
  hung or crashed gate let the call through. The docs give Claude Code 2.1.295 as the minimum for `onFailure`;
  what older versions do with the key is not verified. (#70)
- `plugin.json` declares `engines.claude-code >=2.1.295`. Claude Code reads the field from 2.1.323, strips it
  from 2.1.76 to 2.1.322, and from 2.0.15 to 2.1.75 rejects the manifest (`Unrecognized key`), so the plugin does
  not load there at all: no gates, hooks or skills. (#70)
- In a project with `.claude/harness.json`, `guard-write` blocks an Edit, Write or NotebookEdit it cannot read:
  `python3` missing, bad JSON, the wrong payload shape, two different paths, or nothing printed by its reader.
  Projects without `harness.json` are not affected. (#70)
- `merge-gate` blocks on every `harness-is-risk-path` status other than 0 (risk) or 1 (no risk): a matcher
  that cannot run (126/127) or is killed now blocks, where before only exit 2 did. (#74, #75)

**Security fixes**
- `guard-write`, `merge-gate` and `regen-context` run `python3 -I`, so a `json.py` in the project root can no
  longer replace the parser and let a write or merge through. (#70)
- `guard-write` and `regen-context` also cover NotebookEdit (matcher `Edit|Write|NotebookEdit`, reading
  `notebook_path`). (#70)
- `harness-is-risk-path`: a changed file named `--self-check` is matched as a path; the self-check runs only
  when it is the sole argument (#61, #63), and every self-check failure exits 2 (treat as risk), not 1 (#72).

**Changes**
- One escape class and format: `harness-config`'s error text and `doctor` lines now escape the session banner's
  character class (`\p{C}`, default-ignorables, U+2028/U+2029) plus the backslash, as `\\`, `\xNN` (up to
  U+00FF) or `\u{…}` (hex) above, the format `harness-docs-only` already used; it used a narrower list and printed
  `\uXXXX`. Both tools now share one escaper, and a test fails if the class drifts from the banner's. (#48, #57)
- `HARNESS_RISK_NUL=1 harness-is-risk-path <path>...` prints NUL-terminated matches; no argument selects
  it, so every argument stays a path. `harness-docs-only` sets it and names the whole first risk match, even
  one holding a newline. Do not export it: `merge-gate` inherits it, which only joins the names in its
  message. (#53, #57)
- Session banner: more vertical-bar look-alikes and double bars (`⎪`, `‖`, `║`, dandas, …) show as `¦`. Text
  that uses them as punctuation shows `¦` too. (#51, #58)
- The retro nudge and its invalid-config warning are now a user-visible Stop `systemMessage` (before, plain
  stdout that reached no one). They never continue the turn, so a `claude -p` session's final result stays the
  task's own answer; Claude itself does not see the nudge, so ask it to capture what the nudge names. Once per
  session; control characters other than tab and newline are stripped and the text is cut after 2000 characters
  (then `…`). In headless `claude -p` it shows nowhere (stream-json carries it as an informational event) but
  still uses up that session's nudge. (#67, #83)
- `secret-scan` warns on Stripe `sk_live_`/`rk_live_`, Azure `AccountKey=` and GCP service-account JSON. It
  scans typed prompts only and only warns; words such as `disk_live_…` may warn. (#67)
- `/harness:code-review`: reviewers do not report whether a file is a gate change; only the orchestrator
  applies the project's merge rule. A diff that changes how a gate, stage or process works is still
  reported. (#54, #56)
- Examples and docs: the deny list in `examples/.claude/settings.json` passes `harness-audit --project-only`, and
  it pins the marketplace to `v0.8.0`; `examples/.claude/settings.hardened.json` adds a sandbox profile; the root
  README has a Hardening section (Claude Code permissions, sandbox, managed settings; Bash permission rules and the
  sandbox are not a security boundary); `/harness:fanout` no longer says Agent `isolation: worktree` bases on HEAD.
  (#65)
- CI pins the Claude Code CLI to 2.1.352; bump it by hand. (#64)

**Upgrading**
- Update Claude Code to 2.1.295 or later (see Breaking for what older versions do).
- After updating the plugin, run `/reload-plugins` or start a new session: an open session keeps the old
  (fail-open) hooks until then. If the plugin folder itself is removed while a session uses it (cache deleted by
  hand, a `--plugin-dir` or local-marketplace folder moved), every Edit, Write, NotebookEdit and Bash call is
  blocked until `/reload-plugins` or a restart, in every project where the plugin is enabled (from the docs,
  not tested live).
- Install `python3` on every machine that works in a harness project; without it `guard-write` blocks writes.
- Projects that vendor `scripts/harness/`: re-copy all of the plugin's `bin/*` together. A new
  `harness-docs-only` with an old `harness-config` fails at import and fails closed (not docs-only); an old
  `harness-is-risk-path` ignores `HARNESS_RISK_NUL`, so the risk message lists every match. Doctor warns on
  drift.
- Anything that parses `harness-config` output: escapes now read `\u{200b}` where they read `\u200b`.
- Projects that copied `examples/.claude/settings.json`: compare with the new example's deny rules. Its
  marketplace `ref` pin still names `v0.8.0`; set yours to `v0.9.0` (#66).
  The hardened profile is opt-in: copy it over `settings.json` and start Claude Code at the project root.

**Known limitations** (open issues)
- Verified live on Claude Code 2.1.325: a hung (timed-out) or crashed `guard-write` blocks the Write and a
  healthy one allows it; the retro nudge leaves a `claude -p` result intact. Not verified: what versions before
  2.1.295 do with `onFailure`, `/reload-plugins` clearing a vanished-folder lockout, and how the interactive
  terminal shows the nudge (`systemMessage` is documented as shown to the user).
- `harness-audit` checks `guard-write`'s `Edit` and `Write` wiring only, not NotebookEdit or `onFailure` (#77).
- A fake `python3` earlier on Claude Code's `PATH` can still answer for `guard-write` and `merge-gate`
  (accepted: writing into a `PATH` folder already means arbitrary code execution). `retro-capture-nudge`,
  `secret-scan` and `workflow-router` still call `python3` without `-I` (#69); tests pin `-I` on some call sites
  only (#71).
- `guard-write` treats a failed matcher like "no risk" when choosing which guidance to inject; it never
  blocks (deferred, #73).
- `retro-capture-nudge`'s once-per-session file is in a shared temp folder and follows symlinks (deferred, #68).
- `merge-gate` prints file names unescaped in its risk-path block message (#62).
- `harness:security`, `harness:qa` and `harness:ops` lack the code-review reviewers' "merge policy is not a
  finding" line (#60).
- The example's marketplace `ref` pin must be bumped by hand each release (#66). In the hardened profile, the
  `.env*` glob in `denyWrite` works on macOS only; on Linux and WSL2 only the exact `.env` entry applies.
- The example risk list does not cover `.claude/*`, so a project that copies it can change its gate policy
  without a security review (#78).
- Plain visible text such as ` — last done: ` inside a value can still imitate part of the banner line
  (accepted, #43), and the look-alike bar list is not exhaustive.

## 0.8.0 — 2026-12-23
Fixes for most of the 0.7.0 known limitations (a wider banner strip, case-insensitive strict steering, stricter
`scenarioTests`, literal matcher output), and escaped `harness-docs-only` messages.

**Breaking: an empty `scenarioTests` pattern is invalid.**
- `harness-config`: `scenarioTests[N].pattern: ""` makes the config invalid (exit 2,
  `scenarioTests[N].pattern must not be empty (it would match every file)`). It used to match every file.
  `harness-scenario-check` reads the config the same way, so it fails closed too. (#40, #47)

**Fixes**
- Session banner: the strip class is now all of `\p{C}` (adds private use, unassigned and noncharacters) plus
  default-ignorables and U+2028/U+2029. A lone surrogate never reaches it: it arrives as U+FFFD and shows, as
  before. Common vertical-bar look-alikes (fullwidth `｜`, light and heavy box-drawing verticals, `∣`, the
  dental click, …) show as `¦`, like `|`. A blocker row whose title holds tabs keeps 5 columns: the extra
  columns are joined back into the title with spaces. (#39, #43, #50)
- `guard-write`: the strict-only check matches include globs in any letter case, like `harness-is-risk-path`, so
  a miscased path to a strict-only pattern gets the strict note, not the risk note. The `# @strict-paths` marker
  and `harness-is-risk-path`'s `!` excludes stay exact-case. (#36, #46)
- `harness-is-risk-path` prints matches with `printf '%s\n'`, not `echo`, so a matched path prints literally in
  every bash mode: one named `-n` or `-e` was swallowed where `xpg_echo` is off (normal mode), and a backslash was
  interpreted where it is on (POSIX mode in macOS's bash 3.2). Exit codes are unchanged. (#42, #47)
- `harness-docs-only` escapes the paths and refs it prints (`not docs-only: …`, the odd-mode and risk-list
  messages, `cannot diff <base>..<head>`): the banner's character class plus the backslash, as `\\`, `\xNN`
  (up to U+00FF) or `\u{…}`. Exit codes and the docs-only decision are unchanged. (#49, #52)
- Docs: the README and the comment above `harness-config`'s `escapeControl` say exactly what is escaped and
  how, and the README describes the banner's value cleaning. (#45, #47)

**Upgrading**
- Run `harness-config doctor` from a Claude Code session after updating. Replace a `scenarioTests` entry's
  `pattern: ""` with a real pattern, or remove the entry; until then the harness fails closed in that project.
- Projects that vendor `scripts/harness/` (the pre-push gate): re-copy the plugin's `bin/*`. An older copy
  still accepts an empty pattern and prints matches and docs-only messages the old way. Doctor warns when
  `scripts/harness/` differs from the plugin's `bin/`.
- Banner text changes: private-use and unassigned characters disappear, look-alike bars show as `¦`, and a
  tab inside a blocker title shows as a space (a tab in a label name moves part of it into the title).
- `guard-write`: a miscased path to a strict-only pattern now gets the strict note. A path that also matches an
  include above `# @strict-paths` in any case gets the risk note (before, only an exact-case match did).

**Known limitations** (open issues)
- Plain visible text such as ` — last done: ` inside a value can still imitate part of the banner line
  (accepted, #43), and the look-alike bar list is not exhaustive (#51).
- `harness-config` passes some characters the banner strips through raw in error text and doctor lines (soft
  hyphen, U+2065, U+206A–F, variation selectors, U+FFF9–B, tag characters, private-use and unassigned code
  points, among others): its list is narrower than the class the banner uses and `harness-docs-only` copies, and
  `harness-config` (`\uXXXX`), `harness-docs-only` (`\u{…}`) and `harness-is-risk-path` (`%q`) escape
  differently (#48). `harness-is-risk-path` keeps printing a missing list path
  shell-escaped (`printf %q`) (maintainer decision, #41).
- `harness-docs-only`'s risk message prints a matched path that holds a newline cut at the newline (escaped;
  the decision is unaffected), because `harness-is-risk-path` prints one match per line (#53).

## 0.7.0 — 2026-12-21
Scope rules for every task, a security-hardening pass on the gate tools and the session banner, and fixes from
three review waves.

**Breaking: stricter config values.**
- `minVersion` must be `X.Y.Z` (digits) or `""`; anything else (`v1.2.3`, `latest`) makes the config invalid
  (exit 2). `""` means no floor. (#15, #26)
- Array settings check their element types: `mergeGate.stages: [null, 1]` and `visual.widths: ["375"]` are
  invalid. (#13, #26)
- Each `scenarioTests` entry needs a string `root` and a `pattern` that compiles, or the config is invalid and the
  message names the entry. (#30, #37)

**Task pipeline: keep each task to its feature** (#17, #20, #23, #35)
- Stage 0 states two lines that go into every agent brief and the PR body: **Scope** (the feature) and **Must not
  change** (the neighbouring behaviour a reviewer can check). Spec reviewer b, QA and the final advisor check them.
- A change to behaviour outside Scope is `breaks:` (revert it). A pre-existing defect or a non-polish improvement
  noticed outside Scope is `unrelated:` (an Issue, never a fix in that PR); polish outside Scope is a `nit:` line.
  A pre-existing defect inside Scope on a line the PR changes is `breaks:`.
- A fix that changes a gate, stage or process stops and asks the Owner first, even for an in-Scope, HIGH or
  security-floor fix; asking does not defer the fix. Otherwise, where the Scope rule and an existing rule disagree
  (security floor, HIGH loop-back, sibling search, `gap:`), the existing rule wins.
- Fan-out lane briefs carry the Scope lines and route out-of-Scope findings the same way.
- A test pins this wording and four earlier instructions (single final docs push, trunk-scoped security
  baseline, code review posted via `harness-marker`, advisor marker on the pushed head). (#11)

**Fixes**
- `harness-is-risk-path`: a last risk-list line without a trailing newline was ignored (fail-open); it now counts.
  `harness-config doctor` reads the list with the same parser. (#14, #26)
- `guard-write`: its strict-only check had the same last-line bug. (#28, #34)
- `harness-is-risk-path` works in bash POSIX mode (`sh`, `POSIXLY_CORRECT`); a list it cannot read during a match
  now exits 2 (treat as risk) instead of answering "no risk". (#32, #37)
- `harness-config`: the config error text and every `doctor` line are escaped: control characters as `\xNN`, and a
  fixed list of bidi, separator and zero-width characters (U+061C, U+180E, U+200B–F, U+202A–E, U+2028/9,
  U+2060–4, U+2066–9, U+FEFF) as `\uXXXX`; a backslash prints doubled. `get` and `sh` still print values raw for their
  callers. `harness-is-risk-path` prints a missing list path shell-escaped (`printf %q`, octal bytes). Doctor's
  `gh auth status` check times out after 5 s and warns. (#13, #26, #31, #37)
- `doctor` says why it could not parse the risk list (no `bash` on PATH, an older matcher beside it, or an
  unreadable list), suggests the right key for a miscased required key, and reports a `scripts/harness` symlink to
  the plugin's `bin/` as ok. (#29, #33, #37)
- Session banner: every value it prints from a cloned repo or `gh` (config values, blocker issue titles, the branch
  name, the "last done" cell) has control and invisible characters stripped, is cut at 80 characters, and shows
  `|` as `¦`, so a value cannot fake the ` | branch:` part. The config-error warning is stripped and cut at 500.
  (#12, #22, #27, #38)

**Upgrading**
- Run `harness-config doctor` from a Claude Code session after updating. Fix any `minVersion`, array element or
  `scenarioTests` entry it reports; until then the harness fails closed in that project.
- Projects that vendor `scripts/harness/` (the pre-push gate): re-copy the plugin's `bin/*` and `package.json`.
  An older copy reads risk lists differently from the plugin (the last-line fix) and accepts values the plugin now
  rejects. Doctor warns when `scripts/harness/` differs from the plugin's `bin/`.
- Banner text changes: in the values above, emoji joiners and other invisible characters disappear (tabs too,
  except as the column separator in blocker rows), long
  values end in `…`, and `|` shows as `¦`.

**Known limitations** (open issues)
- An empty `scenarioTests` `pattern` is still accepted and matches every file (#40).
- The banner strip does not yet cover every `\p{C}` character (private use, unassigned) (#39), and look-alike
  characters (`｜`, `│`) or plain text such as ` — last done: ` can still imitate parts of the banner line (#43).
- `harness-config` passes some invisible characters through raw in error text and doctor lines (soft hyphen,
  U+206A–F, U+FFF9–B, variation selectors, tag characters); `harness-is-risk-path` prints invisible characters as
  octal (`%q`), not `\uXXXX` (#41).
- In POSIX mode `harness-is-risk-path` prints matched paths with `echo`, so a backslash in a path can be
  interpreted; exit codes are unaffected (#42).
- `guard-write`'s strict-only check is case-sensitive while the matcher's includes are not, so a miscased path can
  get the risk note instead of the strict one (#36).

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
