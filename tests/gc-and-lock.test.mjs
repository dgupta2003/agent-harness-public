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

describe('harness-worktree-gc --apply --quiet (SessionStart) says what it removed', () => {
  // A repo with an origin, a fake gh that reports every PR as merged at its head, and a harness.json.
  const setup = () => {
    const t = mkdtempSync(join(tmpdir(), 'gc-quiet-'));
    const g = (cwd, ...a) => {
      const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
      assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
      return r.stdout.trim();
    };
    const origin = join(t, 'origin.git');
    const root = join(t, 'repo');
    g(t, 'init', '-q', '--bare', '-b', 'main', origin);
    g(t, 'init', '-q', '-b', 'main', root);
    g(root, 'config', 'user.email', 't@t');
    g(root, 'config', 'user.name', 't');
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, '.claude', 'harness.json'), JSON.stringify({ prefix: 'acme', trunk: 'main', repo: 'o/r' }));
    writeFileSync(join(root, '.gitignore'), '.claude/worktrees/\n');
    g(root, 'add', '-A');
    g(root, 'commit', '-qm', 'init');
    g(root, 'remote', 'add', 'origin', origin);
    g(root, 'push', '-q', 'origin', 'main');
    const fake = join(t, 'bin');
    mkdirSync(fake);
    // pr list --head <b>: merged at that branch's local head; --base: nothing stacked; api DELETE: ok.
    writeFileSync(
      join(fake, 'gh'),
      [
        '#!/usr/bin/env bash',
        'case "$*" in',
        '  "pr list --head "*) sha=$(git rev-parse "refs/heads/$4" 2>/dev/null || echo none)',
        '    echo "[{\\"state\\":\\"MERGED\\",\\"headRefOid\\":\\"$sha\\"}]" ;;',
        '  "pr list --base "*) echo "[]" ;;',
        '  "api -X DELETE "*) exit 0 ;;',
        '  *) exit 1 ;;',
        'esac',
      ].join('\n'),
      { mode: 0o755 },
    );
    const gcWith = (pre, ...a) =>
      spawnSync(process.execPath, [join(BIN, 'harness-worktree-gc'), ...a], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${pre}${fake}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: root },
      });
    const gc = (...a) => gcWith('', ...a);
    const lane = (name) => {
      g(root, 'worktree', 'add', '-q', '-b', name, join(root, '.claude', 'worktrees', name));
      g(root, 'push', '-q', 'origin', name);
    };
    const listed = () => g(root, 'worktree', 'list', '--porcelain').split('\n\n').length;
    return { t, root, g, gc, gcWith, lane, listed };
  };

  it('nothing removed: no output at all', () => {
    const { gc } = setup();
    const r = gc('--apply', '--quiet');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
  });

  it('a merged lane removed with --after-merge: exactly one summary line', () => {
    const { root, gc, lane } = setup();
    lane('feat-a');
    const r = gc('--apply', '--quiet', '--after-merge');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'harness gc: removed 1 worktree(s), 1 branch(es)\n');
    assert.ok(!existsSync(join(root, '.claude', 'worktrees', 'feat-a')));
  });

  it('a stale worktree entry pruned: counted in the one line', () => {
    const { root, gc, lane } = setup();
    lane('feat-b');
    rmSync(join(root, '.claude', 'worktrees', 'feat-b'), { recursive: true, force: true });
    const r = gc('--apply', '--quiet');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'harness gc: removed 1 worktree(s), 0 branch(es)\n');
    assert.equal(gc('--apply', '--quiet').stdout, '', 'a second run has nothing to say');
  });

  it('--quiet without --apply removes nothing and says nothing', () => {
    const { root, gc, lane, listed } = setup();
    lane('feat-c');
    rmSync(join(root, '.claude', 'worktrees', 'feat-c'), { recursive: true, force: true });
    const r = gc('--quiet', '--after-merge');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
    assert.equal(listed(), 2, 'the stale entry is still listed');
  });

  it('non-quiet --apply counts a pruned stale entry in removed N', () => {
    const { root, gc, lane } = setup();
    lane('feat-d');
    rmSync(join(root, '.claude', 'worktrees', 'feat-d'), { recursive: true, force: true });
    const r = gc('--apply');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^removed 1; free disk: /m);
  });

  it('the prune still runs when counting worktrees fails', () => {
    const { t, root, gcWith, lane, listed } = setup();
    lane('feat-e');
    rmSync(join(root, '.claude', 'worktrees', 'feat-e'), { recursive: true, force: true });
    // git whose `worktree list` works once (the main listing) and then fails (the counts).
    const wrap = join(t, 'gitwrap');
    mkdirSync(wrap);
    const real = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(
      join(wrap, 'git'),
      `#!/usr/bin/env bash\nif [ "$1 $2" = "worktree list" ]; then\n  [ -e "${wrap}/once" ] && exit 1\n  touch "${wrap}/once"\nfi\nexec "${real}" "$@"\n`,
      { mode: 0o755 },
    );
    const r = gcWith(`${wrap}:`, '--apply', '--quiet');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '', 'an uncountable prune is not reported');
    assert.equal(listed(), 1, 'but the stale entry was pruned');
  });
});

describe('harness-test-lock (#14)', () => {
  const LOCK_TOOL = join(BIN, 'harness-test-lock');
  const lockRun = (lock, cmd, extraEnv = {}, pre = []) =>
    new Promise((resolve) => {
      const c = spawn(LOCK_TOOL, [...pre, 'bash', '-c', cmd], { env: { ...process.env, HARNESS_TEST_LOCK: lock, ...extraEnv } });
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

  // #81: waiters see who holds the lock, builds get their own slot (--max-hold moved to #90).
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (f, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (existsSync(f)) return;
    throw new Error(`timed out waiting for ${f}`);
  };
  const fakePs = (t, line) => {
    const bin = join(t, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'ps'), `#!/bin/bash\nprintf '${line}\\n'\n`, { mode: 0o755 });
    return { PATH: `${bin}:${process.env.PATH}` };
  };

  // maintainer decision (2026-12-29): the wrapped program's basename only, no flags, no arguments
  it('[#81] a waiter prints the holder pid, age and program name, never its arguments', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const holder = lockRun(lock, 'sleep 2; : secret-token-81 --password hunter2-81');
    await waitFor(join(lock, 'pid'));
    const pid = readFileSync(join(lock, 'pid'), 'utf8').trim();
    const w = await lockRun(lock, 'exit 0');
    await holder;
    assert.equal(w.status, 0, w.err);
    assert.ok(w.err.includes(`pid ${pid}`), w.err);
    assert.match(w.err, /pid \d+, \d+(m\d\d)?s, running: bash\)/, `pid, age, program shown: ${w.err}`);
    assert.ok(!/secret-token-81|hunter2-81/.test(w.err), `no arguments shown: ${w.err}`);
  });

  it('[#81] --slot build and the default test slot do not block each other', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const log = join(t, 'log');
    const body = (n) => `echo start${n} >> ${log}; test -d ${lock}${n === 2 ? '.build' : ''} || echo nolock${n} >> ${log}; sleep 1; echo end${n} >> ${log}`;
    const [a, b] = await Promise.all([lockRun(lock, body(1)), lockRun(lock, body(2), {}, ['--slot', 'build'])]);
    assert.deepEqual([a.status, b.status], [0, 0], a.err + b.err);
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    assert.deepEqual(lines.slice(0, 2).sort(), ['start1', 'start2'], lines.join(','));
    assert.ok(!lines.some((l) => l.startsWith('nolock')), `each slot holds its own path: ${lines.join(',')}`);
    assert.ok(!existsSync(lock) && !existsSync(`${lock}.build`), 'both released');
  });

  it('[#81] a bad --slot exits 64 without running the command', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const ran = join(t, 'ran');
    for (const pre of [['--slot', 'Bad/x'], ['--slot', '']]) {
      const r = await lockRun(lock, `touch ${ran}`, {}, pre);
      assert.equal(r.status, 64, `${pre.join(' ')}: ${r.err}`);
      assert.ok(!existsSync(ran), `${pre.join(' ')} ran the command`);
    }
    assert.ok(!existsSync(lock));
  });

  it('[#81] a slot name over 32 chars exits 64; 32 chars run', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const ran = join(t, 'ran');
    const long = await lockRun(lock, `touch ${ran}`, {}, ['--slot', 'a'.repeat(33)]);
    assert.equal(long.status, 64, long.err);
    assert.ok(!existsSync(ran), 'a 33-char slot ran the command');
    const ok = await lockRun(lock, `touch ${ran}`, {}, ['--slot', 'a'.repeat(32)]);
    assert.equal(ok.status, 0, ok.err);
    assert.ok(existsSync(ran) && !existsSync(`${lock}.${'a'.repeat(32)}`));
  });

  it('[#81] the bad-slot error does not echo the name (no escape bytes)', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const r = await lockRun(join(t, 'l'), 'exit 0', {}, ['--slot', 'x\x1b]0;pwn\x07']);
    assert.equal(r.status, 64, r.err);
    assert.ok(!/[\x1b\x07]/.test(r.err), JSON.stringify(r.err));
  });

  it('[#81] -- is not an option: it is the command, as before', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const ran = join(t, 'ran');
    const r = await lockRun(join(t, 'l'), `touch ${ran}`, {}, ['--']);
    assert.equal(r.status, 127, r.err);
    assert.ok(!existsSync(ran), 'the wrapped bash never ran');
  });

  it('[#81] --max-hold is not an option (moved to #90): it is the command, as before', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const ran = join(t, 'ran');
    const r = await lockRun(lock, `touch ${ran}`, {}, ['--max-hold', '1']);
    assert.equal(r.status, 127, r.err);
    assert.ok(!existsSync(ran), 'the wrapped bash never ran');
  });

  it('[#81] an exported HARNESS_TEST_LOCK_MAX_HOLD is ignored (moved to #90)', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const lock = join(t, 'test.lock');
    const e = await lockRun(lock, 'sleep 2; exit 0', { HARNESS_TEST_LOCK_MAX_HOLD: '0.01' });
    assert.equal(e.status, 0, `env HARNESS_TEST_LOCK_MAX_HOLD ignored: ${e.err}`);
    assert.ok(!existsSync(lock));
  });


  it('[#81] the waiter report replaces control characters in the holder program name', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    // macOS and procps ps already escape control bytes; a ps that passes argv through raw must not
    // reach the waiter's terminal (an OSC title sequence here)
    const env = fakePs(t, '/bin/bash /x/harness-test-lock --slot build \\033]0;pwn\\007prog --flag -v secret-arg-81');
    const lock = join(t, 'test.lock');
    const holder = lockRun(lock, 'sleep 2');
    await waitFor(join(lock, 'pid'));
    const w = await lockRun(lock, 'exit 0', env);
    await holder;
    assert.equal(w.status, 0, w.err);
    assert.ok(w.err.includes('running: ?]0;pwn?prog)'), `program shown: ${JSON.stringify(w.err)}`);
    assert.ok(!w.err.includes('secret-arg-81'), `no arguments shown: ${JSON.stringify(w.err)}`);
    assert.ok(!/[\x1b\x07]/.test(w.err), `no terminal escape bytes: ${JSON.stringify(w.err)}`);
  });

  it('[#81] the waiter report shows no attached flag values (mysql -phunter2)', async () => {
    const t = mkdtempSync(join(tmpdir(), 'lock-'));
    const env = fakePs(t, '/bin/bash /x/harness-test-lock --slot build /usr/bin/mysql -phunter2 --token=s3cret db');
    const lock = join(t, 'test.lock');
    const holder = lockRun(lock, 'sleep 2');
    await waitFor(join(lock, 'pid'));
    const w = await lockRun(lock, 'exit 0', env);
    await holder;
    assert.equal(w.status, 0, w.err);
    assert.ok(w.err.includes('running: mysql)'), `program basename only: ${w.err}`);
    assert.ok(!/hunter2|s3cret|--token/.test(w.err), `no flags or values: ${w.err}`);
  });

  it('--self-check passes', () => {
    assert.equal(spawnSync(LOCK_TOOL, ['--self-check']).status, 0);
  });
});
