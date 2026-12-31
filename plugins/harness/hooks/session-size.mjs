#!/usr/bin/env node
// PostToolUse hook: tell a session once at 80% and once at 85% of its context window that the session-size
// rule applies (skills/handoff/SKILL.md, "Session size").
// Window: `context_window.context_window_size` in the hook input (Claude Code 2.1.345+). Not reported => silent,
// never guessed from the model id. Usage: the last main-conversation response in the transcript, input + cache +
// output tokens (what the next request re-sends); it can lag by a response.
// ponytail: measures the model's window. An auto-compact window below it is not in the hook input, so a session that
// compacts earlier gets no reminder; compare with that window if hooks ever receive it.
// Fail-open in every path: a hook must never block or error the session.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LEVELS = [85, 80];
// ponytail: a single tool result over 8 MB written after the last response hides it (silent until the next one).
const TAIL_BYTES = 8 * 1024 * 1024;

function contextTokens(file) {
  const fd = fs.openSync(file, 'r');
  let text;
  try {
    const { size } = fs.fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
    text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, size - buf.length));
  } finally {
    fs.closeSync(fd);
  }
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('"usage"') && !line.includes('"compact_boundary"')) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue; // cut or half-written line
    }
    if (ev?.isSidechain) continue;
    if (ev?.type === 'system' && ev.subtype === 'compact_boundary') return 0; // older usage no longer counts
    const u = ev?.type === 'assistant' && ev.message?.usage;
    if (!u) continue;
    const n =
      (u.input_tokens || 0) +
      (u.cache_read_input_tokens || 0) +
      (u.cache_creation_input_tokens || 0) +
      (u.output_tokens || 0);
    if (n > 0) return n;
  }
  return 0;
}

try {
  const hook = JSON.parse(fs.readFileSync(0, 'utf8'));
  const size = hook.context_window?.context_window_size;
  const id = hook.session_id;
  // agent_id: a subagent cannot switch sessions. The id becomes a file name.
  if (hook.agent_id || !(Number.isInteger(size) && size > 0) || !/^[\w-]{1,100}$/.test(id)) process.exit(0);
  const tokens = contextTokens(hook.transcript_path);
  if (!tokens) process.exit(0);
  const pct = Math.floor((tokens / size) * 100);

  // One empty file per session and level, in the user's own folder (not a shared /tmp).
  const dir = path.join(os.homedir(), '.claude', 'metrics', 'session-size');
  const sentinel = (level) => path.join(dir, `${id}.${level}`);
  const level = LEVELS.find((l) => pct >= l);
  if (!level) {
    for (const l of LEVELS) fs.rmSync(sentinel(l), { force: true }); // compacted: remind again next time
    process.exit(0);
  }
  if (fs.existsSync(sentinel(level))) process.exit(0);
  const cfg = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'harness-config');
  const off = spawnSync(process.execPath, [cfg, 'sh', 'prefix'], { cwd: hook.cwd || process.cwd(), stdio: 'ignore' });
  if (off.status === 3) process.exit(0); // no .claude/harness.json here
  fs.mkdirSync(dir, { recursive: true });
  // wx: created or it throws. Parallel tool calls give one reminder; a symlink is never followed.
  fs.closeSync(fs.openSync(sentinel(level), 'wx'));
  if (level === 85) fs.closeSync(fs.openSync(sentinel(80), 'a')); // the 80% reminder is now moot

  const due =
    level === 85
      ? 'From 85% the work continues in a new session.'
      : 'From 80% no new task, stage or lane starts here: the step in hand is finished, state is made durable and the handoff is written.';
  const additionalContext =
    `This session's context is at ${pct}% of its ${size}-token window (${tokens} tokens). ` +
    `The harness session-size rule applies: ${due} The steps are in the /harness:handoff skill, section "Session size".`;
  const out = { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } };
  if (off.status !== 0) out.systemMessage = '[session-size] WARNING: .claude/harness.json could not be read; run harness-config doctor';
  process.stdout.write(JSON.stringify(out));
} catch {
  // swallow: never block the session
}
