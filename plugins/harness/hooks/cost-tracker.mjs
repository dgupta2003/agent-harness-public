#!/bin/sh
':' //# ; exec node "$0" "$@"
// ^ sh/node polyglot: if this file is ever invoked via `sh`/`bash` (a wiring
// mistake), the line above re-execs it with node instead of letting the shell
// parse JS. Under node, the leading #! line is stripped and `':' //# ;` is an
// inert string + comment. Belt-and-suspenders next to the `node` wiring in
// hooks.json — a hook should run correctly no matter how it's invoked.
// Stop hook: append one per-session usage row to ~/.claude/metrics/costs.jsonl so
// "what did a 5-reviewer /code-review + full pipeline actually cost" is measurable,
// not guessed. Pairs with bin/harness-cost-report.
// Harness off for this project (no .claude/harness.json, harness-config exit 3) => no row.
//
// Correctness note (learned from affaan-m/ecc's cost-tracker): Claude Code writes
// ONE transcript line per assistant content block, and every line for a given
// assistant turn repeats the SAME message.id + the SAME usage object. Summing
// every line double-counts wildly (~2.6x). So we DEDUP usage by message.id.
//
// Fail-open in every path: a hook must never block or error the session. Token
// totals are authoritative; the USD figure is a rough model-rate estimate.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// USD per 1M tokens — APPROXIMATE (first-party API, platform.claude.com pricing page, checked
// 2026-12-18). First substring of the model id that matches wins, so specific ids come first.
// cw = 5-minute cache write, cr = cache read. No 1h-write, batch, fast-mode or data-residency rates.
const RATES = [
  ['fable-5-2', { in: 8, out: 40, cw: 10, cr: 0.2 }],
  ['mythos-5-2', { in: 8, out: 40, cw: 10, cr: 0.2 }],
  ['fable-5-1', { in: 10, out: 50, cw: 12.5, cr: 0.25 }],
  ['mythos-5-1', { in: 10, out: 50, cw: 12.5, cr: 0.25 }],
  ['fable', { in: 10, out: 50, cw: 12.5, cr: 1 }],
  ['mythos', { in: 10, out: 50, cw: 12.5, cr: 1 }],
  ['opus-5-5', { in: 4, out: 20, cw: 5, cr: 0.2 }],
  ['opus-4-1', { in: 15, out: 75, cw: 18.75, cr: 1.5 }],
  ['opus-4-0', { in: 15, out: 75, cw: 18.75, cr: 1.5 }],
  ['opus-4-2', { in: 15, out: 75, cw: 18.75, cr: 1.5 }], // claude-opus-4-20250514
  ['opus', { in: 5, out: 25, cw: 6.25, cr: 0.5 }], // Opus 5, 4.8-4.5
  ['sonnet-5-5', { in: 2, out: 10, cw: 2.5, cr: 0.1 }],
  ['sonnet-5', { in: 2, out: 10, cw: 2.5, cr: 0.2 }],
  ['sonnet-4', { in: 3, out: 15, cw: 3.75, cr: 0.3 }],
  // Haiku 5.5 is priced by prompt length: over 100K prompt tokens, 5x.
  ['haiku-5-5', { in: 0.1, out: 0.5, cw: 0.125, cr: 0.01, over100k: 5 }],
  ['haiku', { in: 1, out: 5, cw: 1.25, cr: 0.1 }],
];
const DEFAULT = RATES.find(([k]) => k === 'sonnet-5-5')[1]; // unknown -> current Sonnet
const rateFor = (model = '') => {
  const m = model.toLowerCase();
  return (RATES.find(([k]) => m.includes(k)) || [, DEFAULT])[1];
};

try {
  const raw = fs.readFileSync(0, 'utf8'); // stdin
  const hook = JSON.parse(raw || '{}');
  const cfg = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'harness-config');
  const off = spawnSync(process.execPath, [cfg, 'sh', 'prefix'], {
    cwd: hook.cwd || process.cwd(),
    stdio: 'ignore',
  });
  if (off.status === 3) process.exit(0);
  const tpath = hook.transcript_path;
  if (!tpath || !fs.existsSync(tpath)) process.exit(0);

  const lines = fs.readFileSync(tpath, 'utf8').split('\n');
  const seen = new Map(); // message.id -> { usage, model }
  for (const line of lines) {
    if (!line.trim()) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    const msg = ev?.message;
    if (ev?.type !== 'assistant' || !msg?.usage || !msg?.id) continue;
    if (!seen.has(msg.id)) seen.set(msg.id, { usage: msg.usage, model: msg.model || '' });
  }
  if (seen.size === 0) process.exit(0);

  const tok = { input: 0, output: 0, cache_read: 0, cache_creation: 0 };
  const models = new Set();
  let usd = 0;
  for (const { usage, model } of seen.values()) {
    const i = usage.input_tokens || 0;
    const o = usage.output_tokens || 0;
    const cr = usage.cache_read_input_tokens || 0;
    const cw = usage.cache_creation_input_tokens || 0;
    tok.input += i;
    tok.output += o;
    tok.cache_read += cr;
    tok.cache_creation += cw;
    if (model) models.add(model);
    const r = rateFor(model);
    const x = r.over100k && i + cr + cw > 100_000 ? r.over100k : 1;
    usd += (x * (i * r.in + o * r.out + cr * r.cr + cw * r.cw)) / 1e6;
  }

  let branch = '';
  try {
    branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: hook.cwd || process.cwd(),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    /* not a repo / detached — leave blank */
  }

  const row = {
    ts: new Date().toISOString(),
    session: hook.session_id || '',
    cwd: hook.cwd || process.cwd(),
    branch,
    turns: seen.size,
    models: [...models],
    tokens: tok,
    approx_usd: Math.round(usd * 100) / 100,
  };

  const dir = path.join(os.homedir(), '.claude', 'metrics');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'costs.jsonl'), JSON.stringify(row) + '\n');
} catch {
  // swallow — never block the session
}
process.exit(0);
