import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'bin', 'harness-lane');
const env = { ...process.env, CLAUDE_PROJECT_DIR: '' };
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

// bare origin + a clone (the main checkout) with harness.json, package.json, package-lock.json, .context.md
const project = ({ harness = true, context = false } = {}) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lane-')));
  const origin = join(base, 'origin.git');
  const main = join(base, 'main');
  git(base, 'init', '-q', '--bare', '-b', 'main', origin);
  git(base, 'clone', '-q', origin, main);
  git(main, 'checkout', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 't@t');
  git(main, 'config', 'user.name', 't');
  if (harness) {
    mkdirSync(join(main, '.claude'));
    writeFileSync(
      join(main, '.claude', 'harness.json'),
      JSON.stringify({ prefix: 'p', trunk: 'main', commands: { install: 'touch installed-marker' } })
    );
  }
  writeFileSync(join(main, 'package.json'), '{"name":"x"}\n');
  writeFileSync(join(main, 'package-lock.json'), '{"lockfileVersion":3}\n');
  if (context) writeFileSync(join(main, '.context.md'), '# L\n## Phase 1 — a\nx\n');
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'init');
  git(main, 'push', '-q', 'origin', 'main');
  mkdirSync(join(main, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(main, 'node_modules', 'dep', 'index.js'), 'x');
  // npm's install record, written after the lockfile: node_modules matches it
  writeFileSync(join(main, 'node_modules', '.package-lock.json'), '{}\n');
  return main;
};
const run = (cwd, ...a) => spawnSync(TOOL, a, { cwd, encoding: 'utf8', env });
const lastLine = (s) => s.trim().split('\n').pop();

describe('harness-lane review fixes (#23)', () => {
  it('review #5: the lane branch does not track the trunk (a plain push cannot land on it)', () => {
    const main = project();
    const r = run(main, 'feat/nt');
    assert.equal(r.status, 0, r.stderr);
    const wt = lastLine(r.stdout);
    const up = spawnSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: wt, encoding: 'utf8' });
    assert.notEqual(up.status, 0, `lane must have no upstream, got ${up.stdout}`);
  });
  it('review #6: node_modules with no install record, or one older than the lockfile, is not cloned', () => {
    const noRecord = project();
    rmSync(join(noRecord, 'node_modules', '.package-lock.json'));
    const r1 = run(noRecord, 'x1');
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(existsSync(join(lastLine(r1.stdout), 'installed-marker')), 'installed, not cloned');
    const stale = project();
    const old = new Date(Date.now() - 3600_000);
    utimesSync(join(stale, 'node_modules', '.package-lock.json'), old, old);
    const r2 = run(stale, 'x2');
    assert.ok(existsSync(join(lastLine(r2.stdout), 'installed-marker')), 'stale record => install');
  });
});

describe('harness-lane', () => {
  it('clones node_modules (real files, no symlink) when the lockfile matches', () => {
    const main = project();
    const r = run(main, 'feat/a-b');
    assert.equal(r.status, 0, r.stderr);
    const wt = join(main, '.claude', 'worktrees', 'feat-a-b');
    assert.equal(lastLine(r.stdout), wt);
    assert.ok(!lstatSync(join(wt, 'node_modules')).isSymbolicLink());
    assert.ok(lstatSync(join(wt, 'node_modules', 'dep', 'index.js')).isFile());
    assert.ok(!existsSync(join(wt, 'installed-marker')), 'install must not run after a clone');
    assert.equal(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat/a-b');
    assert.equal(git(wt, 'rev-parse', 'HEAD'), git(main, 'rev-parse', 'origin/main'));
  });
  it('runs the install command when the lockfile differs', () => {
    const main = project();
    writeFileSync(join(main, 'package-lock.json'), '{"lockfileVersion":3,"changed":1}\n');
    const r = run(main, 'b');
    assert.equal(r.status, 0, r.stderr);
    const wt = join(main, '.claude', 'worktrees', 'b');
    assert.ok(existsSync(join(wt, 'installed-marker')));
    assert.ok(!existsSync(join(wt, 'node_modules')));
  });
  it('generates the context dir in the new worktree', () => {
    const main = project({ context: true });
    const r = run(main, 'c', '--no-deps');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(main, '.claude', 'worktrees', 'c', '.claude', 'context', 'INDEX.md')));
  });
  it('refuses an existing branch or path; exits 2 when the harness is off', () => {
    const main = project();
    git(main, 'branch', 'taken');
    let r = run(main, 'taken', '--no-deps');
    assert.equal(r.status, 1);
    assert.ok(!existsSync(join(main, '.claude', 'worktrees', 'taken')));
    mkdirSync(join(main, '.claude', 'worktrees', 'busy'), { recursive: true });
    r = run(main, 'busy', '--no-deps');
    assert.equal(r.status, 1);
    assert.deepEqual(readdirSync(join(main, '.claude', 'worktrees', 'busy')), []);
    assert.equal(spawnSync('git', ['rev-parse', '--verify', '-q', 'refs/heads/busy'], { cwd: main }).status, 1);
    const off = project({ harness: false });
    r = run(off, 'x', '--no-deps');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /harness off/);
  });
  it('--self-check passes', () => {
    const r = spawnSync(TOOL, ['--self-check'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /harness-lane self-check ok/);
  });
});

describe('harness-lane uses the Node version the project pins (#25)', () => {
  // A fake nvm tree: each "node" prints its own version, so the install command shows which one ran.
  const fakeNvm = (versions) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'nvm-')));
    for (const v of versions) {
      const bin = join(dir, 'versions', 'node', v, 'bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, 'node'), `#!/bin/sh\necho ${v}\n`, { mode: 0o755 });
    }
    return dir;
  };
  const pinned = (nvmrc) => {
    const main = project();
    if (nvmrc !== null) {
      writeFileSync(join(main, '.nvmrc'), nvmrc);
      git(main, 'add', '-A');
      git(main, 'commit', '-q', '-m', 'nvmrc');
      git(main, 'push', '-q', 'origin', 'main');
    }
    writeFileSync(
      join(main, '.claude', 'harness.json'),
      JSON.stringify({ prefix: 'p', trunk: 'main', commands: { install: 'node -v > node-version.txt' } })
    );
    rmSync(join(main, 'node_modules', '.package-lock.json')); // force the install path
    return main;
  };
  const runWith = (cwd, nvmDir, ...a) =>
    spawnSync(TOOL, a, { cwd, encoding: 'utf8', env: { ...env, NVM_DIR: nvmDir } });
  const used = (r) => readFileSync(join(lastLine(r.stdout), 'node-version.txt'), 'utf8').trim();

  it('installs with the newest nvm Node matching .nvmrc\'s major, and says so', () => {
    const nvm = fakeNvm(['v20.5.0', 'v22.1.0', 'v22.10.2', 'v22.9.0']);
    for (const pin of ['22\n', 'v22.23.3\n', '22.1']) {
      const r = runWith(pinned(pin), nvm, `n${pin.trim().replace(/\W/g, '')}`);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(used(r), 'v22.10.2', pin);
      assert.match(r.stderr, /Node v22\.10\.2 \(\.nvmrc\)/);
    }
  });
  it('.node-version works too', () => {
    const nvm = fakeNvm(['v18.0.0', 'v18.20.1']);
    const main = pinned(null);
    writeFileSync(join(main, '.node-version'), '18\n');
    git(main, 'add', '-A');
    git(main, 'commit', '-q', '-m', 'nv');
    git(main, 'push', '-q', 'origin', 'main');
    const r = runWith(main, nvm, 'nv');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(used(r), 'v18.20.1');
  });
  it('a pinned major that is not installed fails before installing, naming the fix', () => {
    const nvm = fakeNvm(['v20.5.0']);
    const main = pinned('22\n');
    const r = runWith(main, nvm, 'miss');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /needs Node 22/);
    assert.match(r.stderr, /nvm install 22/);
    assert.ok(!existsSync(join(main, '.claude', 'worktrees', 'miss', 'node-version.txt')), 'no install with the wrong Node');
  });
  it('no pin, or an alias like lts/*, keeps the Node on PATH', () => {
    const nvm = fakeNvm(['v22.1.0']);
    const ambient = spawnSync('node', ['-v'], { encoding: 'utf8' }).stdout.trim();
    const r1 = runWith(pinned(null), nvm, 'none');
    assert.equal(used(r1), ambient);
    const r2 = runWith(pinned('lts/*\n'), nvm, 'alias');
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(used(r2), ambient);
    assert.match(r2.stderr, /lts\/\*/);
  });
});
