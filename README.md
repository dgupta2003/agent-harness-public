# agent-harness

A Claude Code plugin that runs feature work through a gated multi-agent pipeline: a developer agent on its
own branch, PR + parallel code review, security review on risk paths, QA, ops, then docs. Hooks keep agents
off protected files, block merges that skipped a stage, warn on secrets in typed prompts and track token cost.

The plugin is mechanism only. Each project keeps its own policy: `.claude/harness.json`, a risk-path list and
`.claude/rules/*.md` checklists. With no `harness.json` the plugin stays silent in that repo.

## Quickstart

Install the plugin (once per machine):

```bash
claude plugin marketplace add dgupta2003/agent-harness-public
claude plugin install harness@agent-harness
```

Set up a project:

1. Copy [`examples/.claude/`](examples/) into the project root and edit it (prefix, trunk branch, commands,
   risk paths, the rules for each role). Config keys: [`plugins/harness/README.md`](plugins/harness/README.md).
2. Optional git gate: copy [`project-files/githooks/pre-push`](project-files/githooks/pre-push) to
   `.githooks/pre-push`, copy `plugins/harness/bin/*` and `plugins/harness/package.json` into
   `scripts/harness/`, then `git config core.hooksPath .githooks`.
3. In Claude Code: `/harness:task <branch> <what to build>`.

## Hardening

The harness gates stop mistakes, not a determined evader. Claude Code says the same of its own layers: Bash
permission rules [are not a security boundary](https://code.claude.com/docs/en/permissions.md)
and [Bash sandboxing isn't one either](https://code.claude.com/docs/en/sandboxing.md). For a hard boundary,
run in a container or VM.

- **Deny rules** (both example settings files): force-push, `rm -rf`, `.env` reads, and Edit on
  `.claude/harness.json`, the risk list, the steer files, `.githooks/` and `scripts/harness/` (the committed
  tripwire hook runs it at session start, outside any sandbox). In permission rules `/path` anchors at the
  settings source (the directory Claude Code was started in for `.claude/settings.json`, so start it at the
  project root; `~/.claude` for user settings, the file's own directory for `--settings <file>`) and `./path` at
  the current directory ([where a pattern anchors](https://code.claude.com/docs/en/permissions.md)). guard-write
  blocks the same files in-session; the deny rules are a second layer that holds even if the plugin is disabled.
  Pin the marketplace `ref` to a tag, or to a full commit SHA, which cannot move.
- **Sandbox profile** [`examples/.claude/settings.hardened.json`](examples/.claude/settings.hardened.json).
  Claude Code does not read that file by name: copy it over `.claude/settings.json`. Passing it with
  `--settings` would anchor its `/path` deny rules at that file's directory, so they would miss.
  `sandbox.enabled` turns the sandbox on; `allowUnsandboxedCommands: false` stops Claude rerunning a blocked
  command outside it (`dangerouslyDisableSandbox` is ignored); `failIfUnavailable: true` exits at startup
  instead of running unsandboxed. `denyWrite` lists only `harness.json`, the risk list, the steer files,
  `.githooks/`, `.env`, `.env*` and `scripts/harness/`. `.env*` covers every env file on macOS only: on Linux
  and WSL2 sandbox write paths take no wildcard but a trailing `/**`, so name each extra env file there. Writes
  to `.git/config`, `.git/hooks` and `.claude` settings can already fail for sandboxed commands (see `/sandbox`
  > Config > Writes denied); denying all of `.git` would break commits, and a sandboxed command can still plant
  files elsewhere in `.git` that git later runs outside the sandbox ([git
  data](https://code.claude.com/docs/en/sandbox-reference.md)). The profile pre-allows no network domains, so
  `git push` and `gh` prompt, or fail in an unattended run: add the hosts you need to
  `sandbox.network.allowedDomains` (e.g. `github.com`, `api.github.com`); once managed settings turn the sandbox
  on with `allowUnsandboxedCommands: false` or `allowManagedDomainsOnly`, repository `allowedDomains` entries
  are ignored, so add them in managed settings ([admin
  config](https://code.claude.com/docs/en/sandbox-admin-config.md)). Edit deny rules feed the sandbox's
  `denyWrite` too. Sandbox paths differ from permission rules: bare or `./` is relative to the project root.
  Keys: [settings](https://code.claude.com/docs/en/settings-reference.md), [sandbox
  reference](https://code.claude.com/docs/en/sandbox-reference.md).
- **Platforms**: the sandbox runs on macOS, Linux and WSL2, not native Windows, where `failIfUnavailable: true`
  makes Claude Code exit at startup ([admin config](https://code.claude.com/docs/en/sandbox-admin-config.md)).
  Linux and WSL2 need extra packages ([sandbox setup](https://code.claude.com/docs/en/sandbox-setup.md)).
- **Org-locked settings** (managed settings only, see
  [managed settings](https://code.claude.com/docs/en/managed-settings.md)): `allowManagedHooksOnly` (only
  managed hooks run; this also stops the plugin's own hooks unless your org ships them managed),
  `allowManagedPermissionRulesOnly` (developers' permission rules are ignored), `strictKnownMarketplaces` (an
  allowlist of marketplace sources, e.g. this repo pinned by `ref`). `permissions.disableBypassPermissionsMode:
  "disable"` works in any scope, typically managed. `permissions.denyInsteadOfPrompting: true` turns prompts
  into denials for unattended runs, but only user, managed or `--settings` scope honour it: a repository
  cannot set it.
- **Merge enforcement**: the harness merge gate is an in-session hook. For a server-side required check,
  Team and Enterprise orgs can use [Claude Approvals](https://code.claude.com/docs/en/approvals.md) (public
  beta, `.claude/approvals.yml`); it blocks a merge only when "Claude Approvals" is a required GitHub check
  and the policy is enforced, not in `mode: observe`.

## Layout

| Path | What |
|---|---|
| `.claude-plugin/marketplace.json` | this repo is a plugin marketplace |
| `plugins/harness/` | agents, skills, hooks and `bin/` tools; [contract](plugins/harness/README.md) |
| `project-files/githooks/` | pre-push hook a project commits |
| `examples/` | sample project config |
| `tests/` | `node --test tests/*.test.mjs` |
| `docs/` | changelog, lineage of third-party pieces |

## Developing

- Live test in a project: `claude --plugin-dir /path/to/agent-harness-public/plugins/harness`, `/reload-plugins` after edits.
- Keep green: `node --test tests/*.test.mjs`, every `plugins/harness/bin/* --self-check`, `claude plugin validate plugins/harness`.
- Release: bump `plugins/harness/.claude-plugin/plugin.json`, add a `docs/CHANGELOG.md` entry, bump the examples' marketplace `ref` (`examples/.claude/settings*.json`) to the new tag in the same release PR, tag `vX.Y.Z`.

## License

MIT ([`LICENSE`](LICENSE)). Vendored third-party pieces keep their licences: [`LICENSES/`](LICENSES/),
[`docs/LINEAGE.md`](docs/LINEAGE.md).
