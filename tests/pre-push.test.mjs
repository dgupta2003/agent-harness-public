// project-files/githooks/pre-push, ported from the original project's harness test 'pre-push' block
// (harness-model-split-S8), plus config-driven commands and tool lookup via HARNESS_BIN.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(ROOT, 'project-files', 'githooks', 'pre-push');
const Z = '0'.repeat(40);

function fixture(config = { prefix: 'acme', trunk: 'staging', commands: { test: 'npm test' } }) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-prepush-'));
  execFileSync('git', ['init', '-q', dir]);
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'harness.json'), JSON.stringify(config));
  // fake npm on PATH and fake gate tools in HARNESS_BIN; each records that it ran
  const fakes = join(dir, '.fakes');
  const bin = join(dir, '.hbin');
  mkdirSync(fakes);
  mkdirSync(bin);
  const rec = (name) => `#!/bin/sh\ntouch "$CALLED_DIR/${name}"\n`;
  writeFileSync(join(fakes, 'npm'), rec('npm'), { mode: 0o755 });
  for (const t of ['harness-audit', 'harness-spec-advisor-check', 'harness-scenario-check'])
    writeFileSync(join(bin, t), rec(t), { mode: 0o755 });
  symlinkSync(join(ROOT, 'plugins', 'harness', 'bin', 'harness-config'), join(bin, 'harness-config'));
  return { dir, fakes, bin };
}

function push(fx, stdin, env = {}) {
  const called = mkdtempSync(join(tmpdir(), 'harness-called-'));
  const r = spawnSync('bash', [HOOK, 'origin', 'x'], {
    cwd: fx.dir,
    input: stdin,
    encoding: 'utf8',
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: '/nonexistent',
      PATH: `${fx.fakes}:${process.env.PATH}`,
      HARNESS_BIN: fx.bin,
      CALLED_DIR: called,
      ...env,
    },
  });
  const ran = (n) => existsSync(join(called, n));
  return { status: r.status, stdout: r.stdout, ran };
}

describe('pre-push', () => {
  test('[harness-model-split-S8] a delete-only push skips the gates; a normal push runs them', () => {
    const fx = fixture();
    const del = push(
      fx,
      `(delete) ${Z} refs/heads/a ${'1'.repeat(40)}\n(delete) ${Z} refs/heads/b ${'2'.repeat(40)}\n`
    );
    assert.equal(del.status, 0);
    assert.equal(del.ran('npm'), false);
    assert.match(del.stdout, /delete only, skipped/);
    const normal = push(
      fx,
      `refs/heads/a ${'3'.repeat(40)} refs/heads/a ${Z}\n(delete) ${Z} refs/heads/b ${'2'.repeat(40)}\n`
    );
    assert.equal(normal.ran('npm'), true);
    assert.equal(normal.status, 0, normal.stdout);
    for (const t of ['harness-audit', 'harness-spec-advisor-check', 'harness-scenario-check'])
      assert.equal(normal.ran(t), true, t);
    assert.match(normal.stdout, /type-check +skipped/);
    assert.match(normal.stdout, /test +ok/);
  });

  test('a failing gate aborts the push', () => {
    const fx = fixture({ prefix: 'p', trunk: 't', commands: { lint: 'false' } });
    const r = push(fx, '');
    assert.equal(r.status, 1);
    assert.match(r.stdout, /lint +FAILED/);
    assert.match(r.stdout, /Push aborted/);
  });

  test('missing tools or harness.json abort the push', () => {
    const fx = fixture();
    const noBin = push(fx, '', { HARNESS_BIN: join(fx.dir, 'nope') });
    assert.equal(noBin.status, 1);
    assert.match(noBin.stdout, /harness tools not found/);
    rmSync(join(fx.dir, '.claude', 'harness.json'));
    const off = push(fx, '');
    assert.equal(off.status, 1);
    assert.match(off.stdout, /no \.claude\/harness\.json/);
    assert.equal(off.ran('npm'), false);
  });
});

describe('pre-push: docs-only pushes skip type-check, lint and tests (#17)', () => {
  const g = (dir, ...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  function repoFixture() {
    const fx = fixture({ prefix: 'p', trunk: 'staging', commands: { typecheck: 'npm run tc', lint: 'npm run lint', test: 'npm test' } });
    writeFileSync(join(fx.dir, '.claude', 'risk-paths'), 'src/pay/*\n');
    symlinkSync(join(ROOT, 'plugins', 'harness', 'bin', 'harness-docs-only'), join(fx.bin, 'harness-docs-only'));
    mkdirSync(join(fx.dir, 'src'));
    writeFileSync(join(fx.dir, 'src', 'a.ts'), 'v1\n');
    g(fx.dir, 'add', '-A');
    g(fx.dir, 'commit', '-qm', 'base');
    const base = g(fx.dir, 'rev-parse', 'HEAD');
    g(fx.dir, 'update-ref', 'refs/remotes/origin/staging', base);
    return { fx, base };
  }
  const commit = (fx, rel, text) => {
    mkdirSync(dirname(join(fx.dir, rel)), { recursive: true });
    writeFileSync(join(fx.dir, rel), text);
    g(fx.dir, 'add', '-A');
    g(fx.dir, 'commit', '-qm', rel);
    return g(fx.dir, 'rev-parse', 'HEAD');
  };

  test('an update that touches only docs skips type-check/lint/test; harness gates still run', () => {
    const { fx, base } = repoFixture();
    const head = commit(fx, 'specs/x.md', 'docs\n');
    const r = push(fx, `refs/heads/b ${head} refs/heads/b ${base}\n`);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.ran('npm'), false);
    assert.match(r.stdout, /type-check, lint, test +skipped \(docs-only push\)/);
    for (const t of ['harness-audit', 'harness-spec-advisor-check', 'harness-scenario-check']) assert.equal(r.ran(t), true, t);
  });
  test('a new branch is compared with origin/<trunk>; code anywhere in the range runs everything', () => {
    const { fx } = repoFixture();
    commit(fx, 'docs/a.md', 'a\n');
    const head = commit(fx, 'specs/y.md', 'y\n');
    const docsOnly = push(fx, `refs/heads/n ${head} refs/heads/n ${Z}\n`);
    assert.equal(docsOnly.ran('npm'), false, docsOnly.stdout);
    const code = commit(fx, 'src/a.ts', 'v2\n');
    const full = push(fx, `refs/heads/n ${code} refs/heads/n ${Z}\n`);
    assert.equal(full.ran('npm'), true, full.stdout);
  });
  test('no stdin, an unknown range or a missing docs-only tool runs everything (fail closed)', () => {
    const { fx, base } = repoFixture();
    const head = commit(fx, 'specs/x.md', 'docs\n');
    assert.equal(push(fx, '').ran('npm'), true);
    assert.equal(push(fx, `refs/heads/b ${head} refs/heads/b ${'9'.repeat(40)}\n`).ran('npm'), true);
    rmSync(join(fx.bin, 'harness-docs-only'));
    assert.equal(push(fx, `refs/heads/b ${head} refs/heads/b ${base}\n`).ran('npm'), true);
  });
});
