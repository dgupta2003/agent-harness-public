---
name: handoff
description: Compact the current conversation into a handoff prompt/document so a fresh session can continue the work. Also holds the session-size rule. Use when a session reaches 80% of its context, when a child session or orchestrator has to be replaced by a new one, or when the user asks for a handoff.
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

## Session size

A long session hands over to a new one at 80 to 85% of its context. This holds for the orchestrator and for
every child session. Never plan on auto-compact, or on working until "Prompt is too long".

- **From 80%:** start no new task, stage or lane. Finish the step in hand, make state durable and write the
  handoff (steps 1 to 3 above).
- **By 85%:** the work continues in a new session.

**Measure** before each new task, stage or lane, and before a large read:
- Claude desktop app: `mcp__ccd_session_mgmt__get_usage` gives `context.percentUsed`, for this session or, with
  `session_id`, for a child. An idle child reports it unavailable, so children also state their own percentage
  when they report.
- Terminal, or wherever that tool is missing: `/context`, which the user runs. If you cannot measure, ask for it
  at a stage boundary, and hand over early rather than late.
- The percentage is of the model's window. If the session auto-compacts at a smaller size (`/autocompact` shows
  it), take 80 and 85% of that size.
- The plugin's `session-size` hook reminds a session at 80% and at 85% where Claude Code reports the window. No
  reminder does not mean there is room.

**Child session**
1. The child commits, and pushes if it is its turn (`/harness:fanout` section 4). It writes its handoff: branch,
   head sha, stage, what is left, what is not pushed, traps.
2. It tells the orchestrator where the handoff is and at what percentage it stopped, then stops. It writes
   nothing more to the worktree.
3. The orchestrator starts a fresh session on the same branch and worktree, with the handoff in its brief.
   Only if the app cannot start a session in that worktree: ask the old session for one last command,
   `git switch --detach`, and have the new one check the branch out in its own worktree. `harness-lane` did not
   prepare that one, so the new session first installs the dependencies and runs `harness-gen-context`.
4. The new session names the branch, head sha and next step, and deletes the handoff file, at the path the child
   reported, once it has read it (left in the lane, an ignored file stops `harness-worktree-gc` from removing the merged worktree).
5. With that confirmed, the orchestrator archives the old session. Archiving can delete the old session's
   worktree: while the new session works in it, only stop the old one, and archive it when the new one is done.
   Before archiving, `git status --porcelain --ignored` in the old worktree lists nothing that is still needed.

Only one session writes to a worktree at a time.

**Orchestrator**
1. Update the handoff: the lanes with their session addresses, branches, PRs and stages, plus what waits for the owner.
2. Start the new orchestrator with it and confirm it picked up.
3. Tell every running child the new orchestrator's address.
4. Tell the owner which session coordinates now, then stop coordinating: no more dispatches, pushes or merges.

**No tool to start a session** (a terminal, for example): print the handoff as a prompt and ask the owner to start
the new session with it, for a child or for the orchestrator.

**Subagent:** it cannot switch. Give it a smaller piece, and split what is left over several subagents.
