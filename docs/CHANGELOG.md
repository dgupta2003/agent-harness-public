# Changelog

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
