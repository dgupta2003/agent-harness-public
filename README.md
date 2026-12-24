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
- Release: bump `plugins/harness/.claude-plugin/plugin.json`, add a `docs/CHANGELOG.md` entry, tag `vX.Y.Z`.

## License

MIT ([`LICENSE`](LICENSE)). Vendored third-party pieces keep their licences: [`LICENSES/`](LICENSES/),
[`docs/LINEAGE.md`](docs/LINEAGE.md).
