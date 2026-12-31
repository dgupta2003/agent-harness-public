---
name: fanout
description: Run a wave of parallel /harness:task lanes (several branches at once, one worktree each). Use when an orchestrator dispatches two or more developer lanes, or asks how to preflight, isolate, test, push, merge or close out a fan-out wave.
---

# Fan-out wave runbook

One checklist for a wave of parallel lanes. Each lane is a normal `/harness:task` run; this skill only
covers what running several at once adds. Developer rules (exit criteria, build and runtime
restrictions) live in the `harness:developer` agent and `.claude/rules/developer.md`; point lane briefs
there instead of restating them.

Project facts: `<trunk>` = `harness-config get trunk`, `<prod>` = `harness-config get prod`,
`<repo>` = `harness-config get repo` (exit 3: no harness config here, say so and stop; exit 2: report
and stop). Project specifics for a wave (CI host, emulators, dependency install, push environment,
conflict rules, branches never to delete, wave-end cleanup) are under `## Fan-out` in
`.claude/rules/task.md`; apply them at the matching step below.

## 1. Preflight (orchestrator, before dispatch)
- [ ] Harness current: no `HARNESS STALE` line in the session banner (it only checks the main checkout,
      so run the orchestrator there). If there is one, stop: the Owner pulls the main checkout
      (`git pull --ff-only`) and you restart the session.
- [ ] `git fetch origin`
- [ ] `harness-worktree-gc --apply`
- [ ] `harness-preflight --lanes=<lanes>`, run from the main checkout (disk is measured on the current
      directory's filesystem). Fan out at most the `recommended lanes` it prints, whatever the exit code
      (exit 2: a floor failed, see its `fail` lines; a `warn lanes:` line also means fewer). If it prints
      no `recommended lanes` line (bad flag, exit 64; a crash; command not found), stop: do not fan out.
      On a busy host, tune the load ceiling with `--max-load=<n>` (load per CPU, default 2.0).
- [ ] Any CI or emulator preconditions from `.claude/rules/task.md` hold (e.g. no CI run in progress
      when CI shares this machine).

## 2. Lanes
- One worktree per lane, created by the orchestrator with `harness-lane <branch>`: it fetches and bases
  the lane on `origin/<trunk>` (never a stale main-checkout HEAD; Agent `isolation: "worktree"` bases on
  the remote default branch (`worktree.baseRef: "fresh"`), not the trunk, and installs no dependencies or
  context, so lanes still use `harness-lane`), puts it under `.claude/worktrees/` (gc's scope), generates the context
  fragments, and gives the lane its own dependencies (a copy-on-write clone when the lockfile matches,
  else an install; never a symlink to another tree's dependency folder). Its last output line is the path.
- Brief every lane with "wrap test runs in `harness-test-lock`" (below) and "work only in your worktree".
- Every lane brief carries its **Scope** and **Must not change** lines (`/harness:task` Stage 0), plus:
  "a finding outside Scope is never a fix here: route it per finding-tags.md (polish: a `nit:` line;
  otherwise an Issue); a fix or question that changes a gate, stage or process: ask the orchestrator,
  don't improvise. Existing rules win where they disagree (Security floor,
  HIGH loop-back, sibling search, `gap:`: see `/harness:task` and finding-tags.md), except that a gate
  change always asks first."
- Every lane brief also says: "from 80% context, follow Session size in the `/harness:handoff` skill". The same
  rule holds for you: check your own context and each lane's before you dispatch, and replace a full session as
  it describes.

## 3. Test lock (one test / emulator run on the machine at a time)
Wrap every test or emulator run in `harness-test-lock`: it waits for the machine-wide lock, runs the
command, releases (also on failure or Ctrl-C), and exits with the command's code. A lock left by a dead
process is taken over. Never check for a running runner with `pgrep -f <runner>`: it matches its own
shell whenever the check and the run share a command line.

```bash
harness-test-lock <targeted test command> <files>
```
`<targeted test command>` is the one in `.claude/rules/developer.md`, else `harness-config get commands.test`.
The lock path defaults to `$TMPDIR/harness.testlock`; set `HARNESS_TEST_LOCK` in every lane brief only
if lanes run as different users or with different `TMPDIR`s.

## 4. Push and merge
- [ ] Push one lane at a time (pre-push runs the gates), with any runtime the rules file requires on
      PATH in the same command: `git push -u origin <branch>`
- [ ] Merge order: after a lane merges, merge `origin/<trunk>` into the next lane
      (`git fetch origin && git merge origin/<trunk>`). On conflicts in the files the rules file names
      (the context log, spec baselines) keep both sides. Never rebase, never force-push.
- [ ] After each merge, once that lane's agent has finished (gc skips the 6 h gate here and only knows your own
      cwd, so a live lane agent would lose its directory): `harness-worktree-gc --apply --after-merge`. It removes the merged lane's
      worktree and deletes its branch locally and on origin (skipped while any open PR uses the
      branch as head or base). Let gc delete lane branches.
- [ ] A merged branch with no worktree (gc never touches it) goes by hand, only when all hold:
      `gh pr list --head <b> --state merged --json headRefOid` has a `headRefOid` equal to the sha from
      `git ls-remote origin refs/heads/<b>`; `gh pr list --head <b> --state open` and
      `gh pr list --base <b> --state open` are both empty. Then
      `gh api -X DELETE repos/<repo>/git/refs/heads/<b>`.
      Never `<prod>`, `<trunk>`, or a parked branch listed in the rules file (no merged PR = keep).
      Never a name outside `[A-Za-z0-9_./-]`, containing `..`, or starting with `-` or `/`
      (it goes unencoded into the URL).

## 5. Wave end
- [ ] Archive the wave's child desktop sessions (`archive_session`).
- [ ] Run any wave-end cleanup checks the rules file lists; report what the Owner must remove.
- [ ] Report: each lane's PR, merge sha, trunk check result, and anything left for the Owner.

## Known gap
A branch whose worktree was removed some other way (by hand, the Claude Code 30-day sweep) is never
pruned by gc. Use the by-hand check in section 4, or leave it.
