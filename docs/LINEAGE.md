# Lineage

Where third-party material in this repo comes from. Everything not listed is original work by the
repo author, released under the top-level `LICENSE` (MIT). Third-party licence texts are in
[`../LICENSES/`](../LICENSES/).

| File(s) | Source | Licence |
|---|---|---|
| `plugins/harness/skills/code-review/SKILL.md` | forked from anthropics `claude-plugins-official` `plugins/code-review`; modified, see header comment | Apache-2.0 (`LICENSES/Apache-2.0-claude-plugins-official.txt`) |
| `plugins/harness/skills/handoff/SKILL.md` | adapted from mattpocock/skills `productivity/handoff` | MIT (`LICENSES/MIT-mattpocock-skills.txt`) |
| `plugins/harness/skills/grill-with-docs/SKILL.md` | from mattpocock/skills `engineering/grill-with-docs` | MIT (`LICENSES/MIT-mattpocock-skills.txt`) |
| `plugins/harness/skills/grilling/SKILL.md` | vendored from mattpocock/skills `productivity/grilling` | MIT (`LICENSES/MIT-mattpocock-skills.txt`) |
| `plugins/harness/skills/domain-modeling/*` | vendored + adapted from mattpocock/skills `engineering/domain-modeling` | MIT (`LICENSES/MIT-mattpocock-skills.txt`) |
| `plugins/harness/skills/wizard/SKILL.md`, `template.sh` | vendored + adapted from mattpocock/skills `engineering/wizard` (template.sh library upstream-verbatim) | MIT (`LICENSES/MIT-mattpocock-skills.txt`) |

## Ideas credited (no code copied)

[ECC](https://github.com/affaan-m/ECC) (MIT) is credited for ideas in `hooks/cost-tracker.mjs` (dedup usage by
`message.id`), `hooks/retro-capture-nudge.sh` (continuous-learning session evaluation) and `bin/harness-audit`
(eval method). A line-level comparison with ECC (2026-12-18) found no shared code beyond boilerplate
(`import assert from 'node:assert/strict'`, `fs.mkdirSync(dir, { recursive: true })`), so no ECC licence text
is required.
