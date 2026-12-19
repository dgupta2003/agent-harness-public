---
name: handoff
description: Compact the current conversation into a handoff prompt/document so a fresh session can continue the work.
argument-hint: "What will the next session be used for?"
---

<!-- Adapted from mattpocock/skills (MIT) productivity/handoff. See LICENSES/ and docs/LINEAGE.md. -->

Write a handoff that lets a fresh session continue this work. Next session's focus: $ARGUMENTS (if empty, infer it from where the work stands).

1. **Make state durable first.** Anything the next session needs that lives only in this conversation goes to its real home before the handoff references it: a status comment on the tracking GitHub issue, a spec/plan in `specs/`, the project's context log, or memory. Done when the handoff can point instead of restate.
2. **Write the handoff** to `docs/SESSION-HANDOFF.md` (confirm it is gitignored; if not, write it to the scratchpad instead) and also print it as a paste-able prompt:
   - one line: what the effort is + branch + standing grants (e.g. autonomous `/harness:task`)
   - **Read first:** pointers (issue numbers, spec paths, memory names), not copies
   - **Done / Held / Open:** held items name who unblocks them and the exact command, if any
   - **Next:** the pick-up options, with a recommendation
   - **Suggested skills:** which skills the next session should call the Skill tool for
   - **Constraints** that bite: merges target the trunk only (`harness-config get trunk`), risk-path gates, no PII in committed files, plus any listed under `## Handoff` in `.claude/rules/docs.md`
3. **Redact** secrets and personal data (emails, phones, addresses, keys) before writing.

Do not duplicate what specs, issues, commits, or diffs already hold: reference them.
