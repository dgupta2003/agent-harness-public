// Pilot friction fixes (first pilot run): worktree-gc regenerable set (#10), harness-test-lock (#14, #5).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

  // #5: Ubuntu 26.04's mkdir (uutils coreutils 0.10) stats, then mkdirs, and both racers succeed. The
  // fake below widens that window to 300 ms so the race is certain, not a CI coin flip.
  it('serializes even when mkdir is not atomic (stat-then-mkdir, #5)', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const bin = join(t, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'mkdir'),
      '#!/bin/bash\n[ "$1" = -p ] && exec /bin/mkdir "$@"\n[ -e "$1" ] && { echo "mkdir: $1: File exists" >&2; exit 1; }\nsleep 0.3\nexec /bin/mkdir -p "$@"\n',
      { mode: 0o755 },
    );
    const lock = join(t, 'test.lock');
    const log = join(t, 'log');
    const body = (n) => `echo start${n} >> ${log}; sleep 0.5; echo end${n} >> ${log}`;
    const env = { PATH: `${bin}:${process.env.PATH}` };
    const [a, b] = await Promise.all([lockRun(lock, body(1), env), lockRun(lock, body(2), env)]);
    assert.deepEqual([a.status, b.status], [0, 0], a.err + b.err);
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    for (let i = 0; i < lines.length; i += 2) assert.equal(lines[i].slice(5), lines[i + 1].slice(3), lines.join(','));
    assert.ok(!existsSync(lock), 'lock released');
  });

  it('a lock dir with no pid file is free; a lock path that is a file or dangling symlink fails fast (#5)', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    mkdirSync(lock); // what a crashed 0.5.7 holder leaves
    const r = await lockRun(lock, 'exit 0');
    assert.equal(r.status, 0, r.err);
    assert.ok(!r.err.includes('waiting'), r.err);
    assert.ok(!existsSync(lock), 'released');
    writeFileSync(lock, '');
    const f = await lockRun(lock, 'exit 0');
    assert.equal(f.status, 73, f.err);
    rmSync(lock);
    symlinkSync(join(t, 'nowhere'), lock); // dangling
    const s = await lockRun(lock, 'exit 0');
    assert.equal(s.status, 73, s.err);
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
