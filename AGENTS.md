# agent-harness — agent instructions

This repo is a Claude Code plugin marketplace. Read `plugins/harness/README.md` (the contract) first.

- Mechanism lives in `plugins/harness/`; no project literals there (CI enforces).
- `project-files/` holds pieces a project commits (the pre-push hook); `examples/` is a sample project config.
- Every change keeps `node --test tests/*.test.mjs`, every `bin/* --self-check`, and
  `claude plugin validate plugins/harness` green.
- Risk paths (`.claude/risk-paths`): hooks, bin tools, manifests, git hooks, CI.
  Changes there need a test that fails first.
- Release: bump `plugins/harness/.claude-plugin/plugin.json` version, add `docs/CHANGELOG.md`, tag.
- Never merge; a maintainer merges.
