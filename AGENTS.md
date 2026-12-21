# agent-harness — agent instructions

This repo is a Claude Code plugin marketplace. Read `plugins/harness/README.md` (the contract) first.

- Mechanism lives in `plugins/harness/`; no project literals there (CI enforces).
- `project-files/` holds pieces a project commits (the pre-push hook); `examples/` is a sample project config.
- Every change keeps `node --test tests/*.test.mjs`, every `bin/* --self-check`, and
  `claude plugin validate plugins/harness` green.
- Risk paths (`.claude/risk-paths`): hooks, bin tools, manifests, git hooks, CI.
  Changes there need a test that fails first.
- Release: bump `plugins/harness/.claude-plugin/plugin.json` version, add `docs/CHANGELOG.md`, tag.
- Merging (overrides the `/harness:task` stops at Stage 1→2, at risk-path handoffs and at Stage 6 "Do not merge"
  in this repo): merge a PR yourself with a bare `gh pr merge <N> --merge` once it is green. Green means all of:
  - `gh pr checks <N>` shows every check `pass` on the head sha; while any is pending, wait and re-check;
    cancelled or failed is not green (a job skipped by the workflow's own condition is fine);
  - every stage posted its marker on the current head via `harness-marker` after its agent actually ran
    (a stage that does not apply posts only the `--na` / `--skipped <why>` form), including the
    `harness:advisor <head sha>` marker; any non-docs push re-runs the stages;
  - every `breaks:` finding is fixed (or deferred by the maintainer), and there is no advisor BLOCKER.
- Maintainer-merged (gate changes), whatever the reviews say: a PR that touches what decides "green" or this rule —
  `AGENTS.md`/`CLAUDE.md`, `.github/workflows/*`, `project-files/githooks/*`, the stage and finding rules
  (`plugins/harness/skills/task/*`, `plugins/harness/skills/code-review/*`, `plugins/harness/agents/*`),
  `plugins/harness/hooks/merge-gate.sh`, `guard-write.sh`, `hooks.json`, `plugins/harness/bin/harness-is-risk-path`,
  `harness-marker`, `harness-docs-only`, `harness-config`, anything under the repo-root `.claude/`, or that removes
  or weakens an existing test (adding tests is fine). Other risk-path PRs merge like any other once green (their
  security stage and the risk-path advisor ran for real).
- Tag `vX.Y.Z` after a merge only when it bumped `plugin.json` and added a CHANGELOG entry.
- Bring the maintainer only: HIGH security or security-floor findings, `gap:` product calls, advisor BLOCKERs,
  gate-change PRs, and outward-facing steps beyond the merge.
- Outside contributions: markers count only from OWNER/MEMBER/COLLABORATOR comments, so a fork PR is reviewed and
  merged by the maintainer.
