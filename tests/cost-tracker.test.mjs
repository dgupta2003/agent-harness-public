// cost-tracker hook: the approximate USD it appends uses each model family's published rate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'hooks', 'cost-tracker.mjs');

// One assistant turn with `usage` on `model`; returns the row's approx_usd.
function usdFor(model, usage) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-cost-'));
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 't' }));
  const transcript = join(dir, 't.jsonl');
  writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { id: 'm1', model, usage } }) + '\n');
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ transcript_path: transcript, cwd: dir, session_id: 's' }),
    env: { ...process.env, HOME: dir, CLAUDE_PROJECT_DIR: '' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const rows = readFileSync(join(dir, '.claude', 'metrics', 'costs.jsonl'), 'utf8').trim().split('\n');
  return JSON.parse(rows.at(-1)).approx_usd;
}

const M = 1e6;
test('cost-tracker: per-model rates (docs pricing page, 2026-12-18)', () => {
  assert.equal(usdFor('claude-opus-5-5', { input_tokens: M, output_tokens: M }), 24);
  assert.equal(usdFor('claude-opus-4-8', { input_tokens: M, output_tokens: M }), 30);
  assert.equal(usdFor('claude-fable-5-2', { input_tokens: M, output_tokens: M }), 48);
  assert.equal(usdFor('claude-mythos-5-1', { output_tokens: M }), 50);
  assert.equal(usdFor('claude-sonnet-5-5', { input_tokens: M, cache_read_input_tokens: M }), 2.1);
  assert.equal(usdFor('claude-sonnet-4-6', { input_tokens: M, output_tokens: M }), 18);
  assert.equal(usdFor('claude-haiku-5-5', { input_tokens: 90_000, output_tokens: 2 * M }), 1.01);
  assert.equal(usdFor('claude-haiku-5-5', { input_tokens: 50_000, cache_read_input_tokens: 150_000, output_tokens: M }), 2.53, 'over 100K prompt: 5x');
  assert.equal(usdFor('claude-opus-4-20250514', { output_tokens: M }), 75);
  assert.equal(usdFor('claude-sonnet-5', { cache_read_input_tokens: M }), 0.2);
  assert.equal(usdFor('claude-haiku-4-5', { input_tokens: M, cache_creation_input_tokens: M }), 2.25);
  assert.equal(usdFor('some-unknown-model', { input_tokens: M }), 2, 'unknown -> current sonnet');
});
