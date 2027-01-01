// session-size hook: reminds once at 80% and once at 85% of the window Claude Code reports, else stays silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../plugins/harness/hooks/session-size.mjs', import.meta.url));
const usageLine = (tokens, extra = {}) =>
  JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    message: {
      id: 'm', model: 'some-model', content: [],
      // split over all four counters, so dropping one changes the sum
      usage: { input_tokens: 10, output_tokens: 1000, cache_creation_input_tokens: 5000, cache_read_input_tokens: tokens - 6010 },
    },
    ...extra,
  });
const setup = ({ config = '{"prefix":"t","trunk":"main"}' } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'session-size-'));
  const home = join(dir, 'home');
  const cwd = join(dir, 'proj');
  mkdirSync(home);
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  spawnSync('git', ['init', '-q', cwd]);
  if (config !== null) writeFileSync(join(cwd, '.claude/harness.json'), config);
  const transcript = join(dir, 't.jsonl');
  let warned;
  const run = (lines, input = {}) => {
    warned = undefined;
    if (lines) writeFileSync(transcript, lines.join('\n') + '\n');
    const payload = {
      session_id: 's1', transcript_path: transcript, cwd, hook_event_name: 'PostToolUse',
      context_window: { context_window_size: 200000 }, ...input,
    };
    const r = spawnSync(process.execPath, [HOOK], {
      cwd, input: typeof input === 'string' ? input : JSON.stringify(payload), encoding: 'utf8',
      env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: '' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    if (!r.stdout) return '';
    const { systemMessage, hookSpecificOutput: out } = JSON.parse(r.stdout);
    warned = systemMessage;
    assert.equal(out.hookEventName, 'PostToolUse');
    return out.additionalContext;
  };
  return { dir, home, run, warning: () => warned };
};

test('reminds once at 80% and once more at 85%, from the reported window', () => {
  const { run } = setup();
  assert.equal(run([usageLine(159999)]), '');
  assert.match(run([usageLine(160000)]), /80%.*200000/s);
  assert.equal(run([usageLine(165000)]), '');
  assert.match(run([usageLine(170000)]), /85%/);
  assert.equal(run([usageLine(190000)]), '');
});

test('the same tokens in a 1M window are far from the limit', () => {
  const { run } = setup();
  assert.equal(run([usageLine(190000)], { context_window: { context_window_size: 1000000 } }), '');
  assert.match(run([usageLine(800000)], { context_window: { context_window_size: 1000000 } }), /1000000/);
});

test('names the rule by its skill', () => {
  assert.match(setup().run([usageLine(160000)]), /\/harness:handoff/);
});

test('reminds again after the context dropped below 80%', () => {
  const { run } = setup();
  assert.notEqual(run([usageLine(172000)]), '');
  assert.equal(run([usageLine(40000)]), '');
  assert.notEqual(run([usageLine(172000)]), '');
});

test('a jump straight past 85% does not bring the 80% reminder later', () => {
  const { run } = setup();
  assert.match(run([usageLine(172000)]), /From 85%/);
  assert.equal(run([usageLine(168000)]), '');
});

test('an invalid harness.json: still reminds, and warns about the config', () => {
  const bad = setup({ config: '{"prefix":"t"}' });
  assert.match(bad.run([usageLine(160000)]), /80%/);
  assert.match(bad.warning(), /harness-config doctor/);
  const ok = setup();
  ok.run([usageLine(160000)]);
  assert.equal(ok.warning(), undefined);
});

test('sessions are independent', () => {
  const { run } = setup();
  assert.notEqual(run([usageLine(160000)]), '');
  assert.notEqual(run([usageLine(160000)], { session_id: 's2' }), '');
});

test('uses the last main-conversation usage, past later non-usage lines and bad JSON', () => {
  const { run } = setup();
  const tail = [JSON.stringify({ type: 'user', message: { content: '"usage" x' } }), '{"usage" broken'];
  assert.equal(run([usageLine(190000), usageLine(20000), ...tail]), '');
  assert.equal(run([usageLine(20000), usageLine(190000, { isSidechain: true }), ...tail]), '');
  assert.notEqual(run([usageLine(20000), usageLine(165000), ...tail]), '');
});

test('an all-zero (synthetic) usage is skipped, and usage from before a compaction is not used', () => {
  const { run } = setup();
  const zero = JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } } });
  const compact = JSON.stringify({ type: 'system', subtype: 'compact_boundary' });
  assert.equal(run([usageLine(190000), compact]), '');
  assert.notEqual(run([usageLine(165000), zero]), '');
});

test('finds the usage in the tail of a large transcript', () => {
  const { run } = setup();
  const big = JSON.stringify({ type: 'user', message: { content: 'é'.repeat(3_000_000) } });
  assert.notEqual(run([big, usageLine(165000)]), '');
});

test('silent when the window is not reported (older Claude Code): never guesses one', () => {
  const { run } = setup();
  for (const context_window of [undefined, null, {}, { context_window_size: 0 }, { context_window_size: '200000' }]) {
    assert.equal(run([usageLine(990000)], { context_window }), '');
  }
});

test('silent in a subagent, which cannot switch', () => {
  assert.equal(setup().run([usageLine(190000)], { agent_id: 'a1', agent_type: 'Explore' }), '');
});

test('silent where the harness is off', () => {
  const { run, home } = setup({ config: null });
  assert.equal(run([usageLine(190000)]), '');
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('fails open on bad input, a missing transcript and an unwritable state dir', () => {
  const { run, home } = setup();
  assert.equal(run(null, 'not json'), '');
  assert.equal(run(null, 'null'), '');
  assert.equal(run(null), '');
  writeFileSync(join(home, '.claude'), 'a file, not a directory');
  assert.equal(run([usageLine(190000)]), '');
});

test('state file: an unsafe session id cannot leave the folder, a planted symlink is not followed', () => {
  const { run, home, dir } = setup();
  assert.equal(run([usageLine(190000)], { session_id: '../../evil' }), '');
  assert.equal(run([usageLine(190000)], { session_id: undefined }), '');
  assert.equal(existsSync(join(home, '.claude')), false);
  const state = join(home, '.claude/metrics/session-size');
  mkdirSync(state, { recursive: true });
  symlinkSync(join(dir, 'target'), join(state, 's1.80'));
  assert.equal(run([usageLine(160000)]), '');
  assert.equal(existsSync(join(dir, 'target')), false);
  assert.deepEqual(readdirSync(state), ['s1.80']);
  assert.match(run([usageLine(170000)]), /From 85%/); // the .80 link neither blocks this nor is followed
  assert.equal(existsSync(join(dir, 'target')), false);
});

test('registered on PostToolUse for every tool, without onFailure: block', () => {
  const { hooks } = JSON.parse(readFileSync(new URL('../plugins/harness/hooks/hooks.json', import.meta.url), 'utf8'));
  const entry = hooks.PostToolUse.find((e) => e.hooks.some((h) => h.command.includes('session-size.mjs')));
  assert.ok(entry);
  assert.equal(entry.matcher, undefined);
  assert.equal(entry.hooks[0].onFailure, undefined);
});
