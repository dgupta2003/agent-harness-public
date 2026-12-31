# harness plugin

In-session mechanism for the agent pipeline: agents, skills, Claude Code hooks and `bin/` tools.
Project policy (risk paths, invariants, checklists) lives in each project and is read at run time.

## Contract (every file in this plugin follows it)

### 1. Per-project config: `.claude/harness.json`
Read only through `bin/harness-config`. Three states:

| State | harness-config exit | Hooks | Skills/agents |
|---|---|---|---|
| no `harness.json` | 3 | exit 0 silently (harness off here) | say the project has no harness config and stop (exception: `visual-pass` and `benchmark` still run with defaults and say so — measuring a screen or checking the industry is useful anywhere) |
| invalid / missing required key / unknown key | 2 | blocking hooks exit 2 with its message; nudge hooks print a warning, exit 0 | stop and report |
| ok | 0 | normal behaviour | normal |

Keys (required: `prefix`, `trunk`). The table is the whole schema: any other key, at the top level or inside
one of the objects below (`commands`, `backlog`, `mergeGate`, `guardWrite`, `guardWrite.steer`, `retro`,
`benchmark`, `advisor`, `visual`, `gc`, `banner`, `banner.status`), makes the config invalid (exit 2) with the
closest known key: `unknown key mergegate (did you mean mergeGate?)`. Those objects must be JSON objects, and every
other value must have its type: `mergeGate.enabled` and `benchmark.required` booleans, `backlog.tracker` a number or
string, the list keys arrays whose elements have their type too (`widths` numbers, `scenarioTests` objects with a string `root` and a non-empty `pattern` that compiles as a regex; `stages`, `block`,
`paths`, `staleWatch`, `docsPaths`, `regenerable` strings, so `stages: [null, 1]` is exit 2), the rest strings (`mergeGate.enabled: "yes"` is exit 2, not a gate that stays off). Editor or
comment keys (`$schema`, `//`, `_comment`) are unknown keys too; a vendored `scripts/harness/` older than a key
the project uses rejects it the same way, so re-copy it after upgrading. A typo
would otherwise switch a feature (the merge gate) off without a word. The list lives in `SCHEMA` in
`bin/harness-config`; add a key there and here together.

| Key | Default | Meaning |
|---|---|---|
| `prefix` | — | short project id (`acme`) |
| `name` | prefix | display name in banners |
| `trunk` | — | integration branch PRs target (`staging`) |
| `prod` | `main` | production branch |
| `repo` | from `git remote origin` (GitHub only: an http(s)/git URL must be `github.com`; an ssh origin may also use `ssh.github.com` or an ssh alias `github.com-<word>`, no dots, trusted by name; owner/name of `[\w.-]`; no `%`; anything else gives empty) | `owner/name`; the merge gate refuses a merge when `gh repo view` resolves another repo, or when this is empty. Other hosts or aliases set it explicitly |
| `riskPaths` | `.claude/risk-paths` | glob list file; format below |
| `markerPrefix` | prefix | PR stage markers are `<!-- <markerPrefix>:<stage> -->` |
| `contextSource` / `contextDir` | `.context.md` / `.claude/context` | context log and generated fragments |
| `commands.test` / `.lint` / `.typecheck` | none | project commands agents and checks run |
| `backlog.blockerLabel` / `backlog.tracker` | `p0-blocker` / none | issue label for blockers; tracker issue number |
| `mergeGate.enabled` | `false` | turn the merge gate on |
| `mergeGate.stages` | `code-review security qa ops` | markers required before `gh pr merge` |
| `mergeGate.naLine` | `n/a: no money/auth/rules path` | security skip line that does not count on risk PRs |
| `guardWrite.block` | `[]` | extra globs never written (always blocked: `.env*`, `.claude/harness.json`, `.claude/settings*.json`, `.githooks/*`, `.git/*`, the `riskPaths` file and the steer files, any letter case) |
| `guardWrite.steer.risk` / `.strict` | none | files whose text is injected when editing a risk / strict-only path |
| `retro.paths` | `src/` | paths whose change triggers the retro nudge |
| `staleWatch` | `.claude` | pathspecs compared with `origin/<trunk>` for the HARNESS STALE banner |
| `scenarioTests` | `[]` | extra scenario-test locations: `[{"root": "e2e", "pattern": "<regex>"}]`; `pattern` must be a non-empty regex that compiles (`""` would match every file), anything else is exit 2 naming the element (`scenarioTests[0].pattern must not be empty`) |
| `benchmark.required` / `benchmark.since` | `true` / `2026-12-18` | new specs (not `*.plan.md`) and change proposals dated on/after `since` need `## Benchmark` (`n/a: <reason>` allowed for fixes) |
| `advisor.since` | none (every dated spec) | specs and change proposals dated on/after this need `## Advisor review` (`harness-spec-advisor-check`); older ones are exempt. Must be a real `YYYY-MM-DD` date or `""`, as must `benchmark.since`, and `advisor`/`benchmark` must be objects: anything else makes the config invalid (exit 2) |
| `visual.widths` / `visual.command` | `[375, 768, 1440]` / none | widths `/harness:visual-pass` measures; a project command that runs its own screenshot/audit suite |
| `docsPaths` | `specs/**`, `docs/**`, root `*.md` (+ `contextSource`) | paths `harness-docs-only` treats as unable to change behaviour (merge-gate advisor carry, pre-push skip). A docs path must also be a plain, non-executable file with a document/image extension (md, txt, rst, adoc, png, jpg, gif, webp). Never docs: the risk list, any dot-directory, `.claude/`/`.githooks/`/`.github/` at any depth, `scripts/harness/`, `plugins/`, agent instruction files, files `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` import with `@path`. The paths and refs it prints are escaped like `harness-config`'s error text (the banner's character class plus the backslash: `\\` for a backslash, `\xNN` up to U+00FF, `\u{…}` above); its risk message names the whole first matching path, read from `harness-is-risk-path` with `HARNESS_RISK_NUL=1` |
| `commands.install` | `npm ci` if `package.json` | how `harness-lane` installs dependencies when it cannot clone the main checkout's; runs with the Node major pinned in `.nvmrc` / `.node-version` (newest nvm match) |
| `gc.regenerable` | `[]` | extra ignored directories `harness-worktree-gc` may delete with a merged lane |
| `banner.status.heading` | none | heading of the context-log table whose last row the session banner reports as "last done". The banner cleans every config value, config error, blocker-list cell, branch name and last-done cell it shows: every `\p{C}` code point (control, format, private use, unassigned; a lone surrogate arrives as U+FFFD), every `\p{Default_Ignorable_Code_Point}` and U+2028/U+2029 are stripped, then `\|` and common vertical-bar look-alikes (fullwidth `｜`, light and heavy box-drawing verticals, `∣`, …; not every one) show as `¦` and surrounding whitespace is trimmed, then text longer than 80 characters (500 for the config-error `WARNING` line) is cut to that length ending in `…`. A blocker row with more than 5 tab-separated columns has the extras joined back into its title with spaces, so a title cannot add columns |
| `auditAllowlist` | `.audit-allowlist.json` | dependency-audit allowlist used by `harness-audit-gate` |
| `minVersion` | none | project expects at least this plugin version (`X.Y.Z` digits, or `""` for no floor; anything else is exit 2): the plugin banner warns, and the committed `harness-tripwire` SessionStart hook warns when the plugin is missing, disabled or older |

Setup check: `harness-config doctor` prints one `ok` / `warn` / `fail` line per check: the config (none: how
to start, exit 3; invalid: the reason, exit 2), required keys, `repo` (warn when it is not `owner/name`, or empty
while `mergeGate.enabled`: every merge would be refused), the risk-path list exists and has globs, counted by
`harness-is-risk-path` run with no arguments and `HARNESS_RISK_LIST_FILE` set (the matcher's own parser; warn on none or a bare `!`), the configured
`guardWrite.steer` files exist, `gh` installed and signed in (warn only; a check still running after 5 s warns), the plugin version against `minVersion`, and whether a vendored
`scripts/harness/` matches the plugin's `bin/` (warn on drift; ok when it is a symlink to this `bin/`). When the risk list cannot be parsed, the fail line names why: no `bash` on PATH, an older `harness-is-risk-path` beside a vendored `harness-config` (re-copy `bin/*`), or a list it could not read. A required key that is miscased or misspelt (`Trunk`) is named in the `missing` error. The config error text (printed with exit 2 by every command that reads the config: all but `--help`/`-h`/`help`/no arguments, `--self-check`, `plugin-root` and `root`; plain `doctor` shows it as its fail line, the others (`doctor <key>` included) on stderr) and every `doctor` line are escaped, as are the paths and refs `harness-docs-only` prints. One class and one format for both (`STRIP_CLASS` and `escapeControl` in `harness-config`): every character the session banner's `HARNESS_STRIP` strips, `[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029]` (control, format such as bidi marks and soft hyphen, surrogate, private-use and unassigned code points, default-ignorables such as variation selectors and tag characters, line/paragraph separators), shows as `\xNN` up to U+00FF and `\u{…}` (hex) above; a backslash prints doubled (`\\`), so it never reads as an escape (escapes already in the text, such as a JSON-quoted value's, show doubled too). Values printed by `get` and `sh` are raw: their callers quote or clean them. `harness-is-risk-path` prints a missing list path with `printf %q` in the C locale instead: those characters as octal bytes (`\342\200\213`), a backslash doubled, never raw. It prints each matching path on its own line; with `HARNESS_RISK_NUL=1` in its environment it ends each match with NUL instead, so a path holding a newline reads whole (exit codes are the same). No argument selects that mode: every argument is a path, since one file name can split into several arguments.
Exit 1 when any line is `fail`, else 0.
`harness-config` alone or `--help` prints the subcommands.

### 2. Risk-path list format
One bash glob per line, repo-relative, `*` spans `/`. `!glob` excludes (checked first). `#` comments.
A line starting `# @strict-paths` starts the strict block: matches below it are "strict-only".

### 3. Names
- Agents: `agents/<role>.md` → invoked as `harness:<role>` (`harness:developer`, `harness:security`,
  `harness:qa`, `harness:ops`, `harness:docs`). Never a project prefix.
- Skills: `skills/<name>/SKILL.md` → `/harness:<name>` (`/harness:task`, `/harness:code-review`, …).
- Tools: `bin/harness-<verb>`, executable, no extension, `#!/usr/bin/env node` (ESM via this
  folder's `package.json`) or `#!/usr/bin/env bash` (bash 3.2 safe). On the Bash tool's PATH while
  the plugin is enabled, so skills call them by bare name.
- Hooks: `hooks/<name>.sh|.mjs`, registered in `hooks/hooks.json` with
  `"${CLAUDE_PLUGIN_ROOT}/hooks/<name>"`. Hooks find `bin/` as `$(dirname "$0")/../bin`.

### 3a. Merge gate (when `mergeGate.enabled`)
- The merge is its own command: `gh pr merge <N> [flags]`, number first, nothing before it (`cd`, `env`, `VAR=`),
  nothing after it (`&&`, pipes, redirects), no `-R`/`--repo`/`GH_REPO`, no backslash, no shell expansion outside single quotes (`{}` `$` backticks globs `~`);
  body via `--body-file`.
- The repo `gh repo view` resolves in the shell's cwd must equal `repo` (or the origin it defaults to); with neither,
  every merge is refused. Fork setups set `repo` explicitly.
- Markers count only from comments by OWNER, MEMBER or COLLABORATOR accounts: post them with a user account that has
  access, not a GitHub App or `github-actions[bot]`.
- It fails closed: any `harness-is-risk-path` status other than 0 (risk) or 1 (no risk) blocks the merge.

### 3b. Gates fail closed
- `merge-gate` (timeout 60 s) and `guard-write` (timeout 15 s) are registered with `"onFailure": "block"`
  (Claude Code 2.1.295+), so a hang or crash blocks the call, whatever `mergeGate.enabled` says.
- In a project with `.claude/harness.json`, `guard-write` blocks an Edit, Write or NotebookEdit whose payload it
  cannot read: `python3` missing, bad JSON, the wrong shape, two different paths.

### 3c. Machine-wide run lock: `harness-test-lock`
`harness-test-lock [--slot <name>] <command> [args...]` waits for the lock, runs the command, releases, and
exits with the command's code.
- Lock path: `$HARNESS_TEST_LOCK`, default `${TMPDIR:-/tmp}/harness.testlock`. A dead holder's lock is taken over.
- `--slot <name>` (default `test`, `[a-z0-9-]`, at most 32 chars): slot `test` locks the path itself, any other slot locks
  `<path>.<name>`, so `--slot build` and test runs never block each other.
- While waiting it prints the holder's pid, age and the basename of the program it wraps (e.g. `node`), never its
  flags or arguments, once, then every 60 s. Control and non-ASCII bytes are escaped (by `ps` or shown as `?`).
- Exit codes: 73 lock path is not a directory, 64 usage or a bad `--slot`.

### 3d. Session size
Long sessions hand over to a new one at 80 to 85% of their context, orchestrator and child sessions alike. The rule
is written once, in `skills/handoff/SKILL.md` ("Session size"); `task` and `fanout` point to it.

The `session-size` hook (PostToolUse, every tool) reminds Claude once at 80% and once at 85%, and again if the
context fell below 80% in between.
- Window: `context_window.context_window_size` from the hook input, which Claude Code sends from 2.1.345. Older
  versions do not send it and get no reminder; the hook never guesses a window.
- Usage: input, cache and output tokens of the last main-conversation response in the transcript. The file can lag,
  so the figure can be one response old.
- It measures the model's window. The hook input does not say where the session auto-compacts, so a session that
  compacts below 80% of the model's window (by default near 400K tokens on 1M-token models) gets no reminder.
- Silent in subagents (they cannot switch) and in projects without `harness.json`. It never blocks: any error exits 0.
- With an invalid `harness.json` it still reminds, and adds a config warning for the user.
- State: empty files `<session id>.80` / `.85` in `~/.claude/metrics/session-size/`.

### 4. Rules
- No project literals in plugin files: no project names, repo slugs, `origin/staging`,
  `src/app/...`, vendor names (CI greps for these). Use config keys; say "the trunk", "the risk-path list".
- Skills and agents never reference `.claude/hooks/...` or `scripts/...`; call `bin/harness-*`.
- Project knowledge comes from the project at run time: `AGENTS.md`/`CLAUDE.md`, `.claude/harness.json`,
  `.claude/rules/<role>.md` (role checklists, e.g. `rules/security.md`), the risk-path list.
- Every `bin/` tool with logic has `--self-check` (pure asserts, no network) and CI runs it.
- Fail closed where the original did; keep every documented ceiling comment (`ponytail:`).

## Fan-out preflight
`harness-preflight` checks the machine before a fan-out wave (`/harness:fanout` §1). It prints one
`ok` / `warn` / `fail` line per check, then `recommended lanes: N` as the last line:
- disk: free space on the current directory's filesystem, at least lanes x `--disk-per-lane` GB.
  Unreadable: `fail` and 0 lanes.
- memory: `MemAvailable` from `$HARNESS_MEMINFO` (default `/proc/meminfo`) when readable, else `vm_stat`
  (free + inactive + speculative pages); at least lanes x `--mem-per-lane` GB. A readable file without
  `MemAvailable` is a `warn`, with no `vm_stat` fallback. Unreadable: `warn`.
- load: 1-min load average per CPU at most `--max-load`. Unreadable: `warn`.
- sessions: running `claude` and `node` (or titled `node (x)`) processes; `fail` above `--max-sessions`
  claude processes (the count includes the caller's own session). `ps` failing: `warn`, or `fail` and 0
  lanes when `--max-sessions` is set.

Flags (`--name=value`), conservative defaults: `--lanes=1`, `--disk-per-lane=2`, `--mem-per-lane=2`,
`--max-load=2.0`, `--max-sessions` unset (count only). Override them per run; there is no `harness.json`
key. Exit 2 if any check fails, 64 on a bad flag, else 0. `recommended lanes` is the smallest of free
disk / `--disk-per-lane`, free memory / `--mem-per-lane`, CPUs x `--max-load` minus the load and, when
`--max-sessions` is set, `--max-sessions` minus the running claude processes (each lane adds one; each
floored at 0), over the checks it could read (an unreadable disk counts as 0). Nothing failed but more lanes planned than recommended adds
`warn lanes: N planned, M recommended`.
