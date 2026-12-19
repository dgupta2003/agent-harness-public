# Example project config

Copy `.claude/` into your project root and edit every file: these are a fictional shop's rules.

| File | Read by |
|---|---|
| `.claude/harness.json` | everything (`harness-config`); keys in [`plugins/harness/README.md`](../plugins/harness/README.md) |
| `.claude/risk-paths` | `harness-is-risk-path`: guard-write, merge gate, `/harness:task` model routing |
| `.claude/rules/<role>.md` | the matching agent or skill (`security.md` for `harness:security`, `task.md` for `/harness:task`, …) |
| `.claude/rules/steer-*.md` | guard-write, injected when editing a risk / strict-only path |
| `.claude/settings.json` | Claude Code: enables the plugin for every clone and runs the committed tripwire |
