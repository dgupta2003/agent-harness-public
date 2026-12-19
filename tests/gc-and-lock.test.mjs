// Pilot friction fixes (first pilot run): worktree-gc regenerable set (#10), harness-test-lock (#14).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'bin');

describe('harness-worktree-gc: test output is regenerable (#10)', () => {
  it('test-results/, playwright-report/, blob-report/ do not keep a merged lane', async () => {
    const { regenerable, dirtyReason } = await import(join(BIN, 'harness-worktree-gc'));
    const re = regenerable('.claude/context');
    for (const d of ['test-results/', 'playwright-report/', 'blob-report/'])
      assert.equal(dirtyReason(`!! ${d}\n`, re), null, d);
    assert.ok(dirtyReason('!! secrets.txt\n', re), 'a real ignored file still keeps the lane');
    assert.ok(dirtyReason('?? new-file.ts\n', re), 'untracked work still keeps the lane');
  });
  it('gc.regenerable adds project directories', async () => {
    const { regenerable, dirtyReason } = await import(join(BIN, 'harness-worktree-gc'));
    const re = regenerable('.claude/context', ['storybook-static', 'out/']);
    assert.equal(dirtyReason('!! storybook-static/\n', re), null);
    assert.equal(dirtyReason('!! out/\n', re), null);
    assert.ok(dirtyReason('!! output/\n', re), 'no prefix match');
  });
});

describe('harness-test-lock (#14)', () => {
  const LOCK_TOOL = join(BIN, 'harness-test-lock');
  const lockRun = (lock, cmd, extraEnv = {}) =>
    new Promise((resolve) => {
      const c = spawn(LOCK_TOOL, ['bash', '-c', cmd], { env: { ...process.env, HARNESS_TEST_LOCK: lock, ...extraEnv } });
      let out = '';
      let err = '';
      c.stdout.on('data', (d) => (out += d));
      c.stderr.on('data', (d) => (err += d));
      c.on('close', (status) => resolve({ status, out, err }));
    });

  it('serializes two concurrent runs (no overlap), and passes each exit code through', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const log = join(t, 'log');
    const body = (n, code) => `echo start${n} >> ${log}; sleep 1; echo end${n} >> ${log}; exit ${code}`;
    const [a, b] = await Promise.all([lockRun(lock, body(1, 0)), lockRun(lock, body(2, 3))]);
    assert.deepEqual([a.status, b.status].sort(), [0, 3]);
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    // each start is immediately followed by its own end: never start1 start2
    for (let i = 0; i < lines.length; i += 2) assert.equal(lines[i].slice(5), lines[i + 1].slice(3), lines.join(','));
    assert.ok(!existsSync(lock), 'lock released');
  });

  it('a lock held by a dead pid is taken over; a failing command still releases', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    mkdirSync(lock);
    const dead = spawnSync('bash', ['-c', 'echo $$']).stdout.toString().trim(); // exited already
    writeFileSync(join(lock, 'pid'), dead);
    const r = await lockRun(lock, 'exit 7');
    assert.equal(r.status, 7);
    assert.ok(!existsSync(lock), 'released after failure');
  });

  it('does not self-match: a command line containing the runner name never blocks itself', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const r = await lockRun(join(t, 'l'), 'echo vitest vitest; exit 0');
    assert.equal(r.status, 0);
  });

  it('--self-check passes', () => {
    assert.equal(spawnSync(LOCK_TOOL, ['--self-check']).status, 0);
  });
});
