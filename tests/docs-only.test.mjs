// harness-docs-only (#15/#17): "this range cannot change behaviour". Shared by merge-gate and pre-push.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'bin', 'harness-docs-only');
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
const put = (root, rel, text = 'x\n') => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
function repo(config = {}) {
  const root = mkdtempSync(join(tmpdir(), 'docs-only-'));
  git(root, 'init', '-q', '-b', 'main');
  put(root, '.claude/harness.json', JSON.stringify({ prefix: 'p', trunk: 'main', riskPaths: '.claude/risk-paths', ...config }));
  put(root, '.claude/risk-paths', 'src/pay/*\ndocs/payments/*\n');
  put(root, 'src/a.ts');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return root;
}
const head = (root) => git(root, 'rev-parse', 'HEAD').stdout.trim();
// commit `files` on top of base; return [base, head]
const change = (root, files, mv) => {
  const base = head(root);
  if (mv) git(root, 'mv', ...mv);
  for (const f of files)
    put(root, f, f.endsWith('harness.json') // keep the config valid: only its content changes
      ? JSON.stringify({ prefix: 'p', trunk: 'main', riskPaths: '.claude/risk-paths', name: String(Math.random()) })
      : `${f} ${Math.random()}\n`);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'c');
  return [base, head(root)];
};
const run = (root, a, b) => spawnSync(TOOL, [a, b], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });

describe('harness-docs-only', () => {
  it('docs paths only => exit 0 (specs, docs, any .md, the context log)', () => {
    const r = repo();
    for (const f of ['specs/x.md', 'docs/notes.txt', 'README.md', 'CHANGES.md', '.context.md', 'docs/img/a.png']) {
      const [a, b] = change(r, [f]);
      assert.equal(run(r, a, b).status, 0, f);
    }
  });
  it('code, harness policy, git hooks, vendored tools or risk paths => exit 1, naming the file', () => {
    const r = repo();
    for (const f of ['src/b.ts', '.claude/rules/qa.md', '.claude/harness.json', '.githooks/pre-push', 'scripts/harness/x.md', 'docs/payments/a.md', 'package.json']) {
      const [a, b] = change(r, ['specs/ok.md', f]);
      const res = run(r, a, b);
      assert.equal(res.status, 1, f);
      assert.match(res.stdout + res.stderr, new RegExp(f.replace(/[.]/g, '\\.')), f);
    }
  });
  it('agent instruction files and CI are never docs, in any letter case (security review)', () => {
    const r = repo();
    for (const f of ['CLAUDE.md', 'AGENTS.md', 'sub/CLAUDE.md', 'skills/x/SKILL.md', 'plugins/harness/agents/qa.md',
      'plugins/harness/README.md', '.github/workflows/ci.yml', '.github/PULL_REQUEST_TEMPLATE.md',
      '.Claude/rules/qa.md', '.GITHOOKS/pre-push', 'claude.MD']) {
      const [a, b] = change(r, [f]);
      assert.equal(run(r, a, b).status, 1, f);
    }
  });
  it('risk list matches in any letter case (docs/Payments/a.md vs docs/payments/*)', () => {
    const r = repo();
    const [a, b] = change(r, ['docs/Payments/a.md']);
    assert.equal(run(r, a, b).status, 1);
  });
  it('policy folders are never docs at any depth (security review)', () => {
    const r = repo();
    for (const f of ['packages/a/.claude/rules/x.md', 'apps/web/.github/x.md', 'sub/.githooks/pre-push']) {
      const [a, b] = change(r, [f]);
      assert.equal(run(r, a, b).status, 1, f);
    }
  });
  it('risk-list exclusions stay exact-case, so a case variant of an excluded file is still risk', () => {
    const r = repo();
    // rewrite the list: include docs/pay/*, exclude exactly docs/pay/README.md
    put(r, '.claude/risk-paths', 'docs/pay/*\n!docs/pay/README.md\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'list');
    const [a, b] = change(r, ['docs/pay/readme.MD']);
    assert.equal(run(r, a, b).status, 1);
    // fresh repo: on a case-insensitive filesystem README.md would overwrite readme.MD above
    const r2 = repo();
    put(r2, '.claude/risk-paths', 'docs/pay/*\n!docs/pay/README.md\n');
    git(r2, 'add', '-A'); git(r2, 'commit', '-qm', 'list');
    const [c, d] = change(r2, ['docs/pay/README.md']);
    assert.equal(run(r2, c, d).status, 0, 'the exact excluded file is still docs');
  });
  it('review #1: code and build config inside docs/ or specs/ are not docs', () => {
    const r = repo();
    for (const f of ['docs/lib.js', 'docs/a.test.ts', 'docs/package.json', 'docs/.gitattributes', 'specs/x.mdx', 'docs/site/app.tsx']) {
      const [a, b] = change(r, [f]);
      assert.equal(run(r, a, b).status, 1, f);
    }
  });
  it('review #2: symlinks, executable bits and submodules are not docs', () => {
    const r = repo();
    const base = head(r);
    mkdirSync(join(r, 'docs'), { recursive: true });
    symlinkSync('../src/a.ts', join(r, 'docs', 'link.md'));
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'link');
    assert.equal(run(r, base, head(r)).status, 1, 'symlink');
    const [c] = change(r, ['docs/plain.md']);
    chmodSync(join(r, 'docs', 'plain.md'), 0o755);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'exec');
    assert.equal(run(r, c, head(r)).status, 1, 'executable bit');
  });
  it('review #3: .md outside docs paths, other agents\' instruction files and @-imported files are not docs', () => {
    const r = repo();
    for (const f of ['src/prompts/system.md', 'GEMINI.md', '.cursor/rules/r.md', 'lib/README.md']) {
      const [a, b] = change(r, [f]);
      assert.equal(run(r, a, b).status, 1, f);
    }
    put(r, 'CLAUDE.md', 'Follow @docs/rules.md and @specs/conventions.md\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'claude');
    for (const f of ['docs/rules.md', 'specs/conventions.md']) {
      const [a, b] = change(r, [f]);
      assert.equal(run(r, a, b).status, 1, `${f} is imported by CLAUDE.md`);
    }
    const [a, b] = change(r, ['docs/other.md', 'README.md', 'docs/img.png']);
    assert.equal(run(r, a, b).status, 0, 'plain docs still docs');
  });
  it('review #4: non-ASCII file names are read correctly', () => {
    const r = repo();
    const [a, b] = change(r, ['docs/\u00e9t\u00e9.md']);
    assert.equal(run(r, a, b).status, 0);
  });
  it('a rename counts both paths (moving code into specs/ is not docs-only)', () => {
    const r = repo();
    change(r, ['specs/keep.md']); // the destination folder must exist for git mv
    const [a, b] = change(r, [], ['src/a.ts', 'specs/a.md']);
    assert.equal(run(r, a, b).status, 1);
  });
  it('empty range => 0; unknown sha => 2 (callers fail closed)', () => {
    const r = repo();
    const h = head(r);
    assert.equal(run(r, h, h).status, 0);
    assert.equal(run(r, 'deadbeef', h).status, 2);
  });
  it('docsPaths overrides the default; harness off => 2', () => {
    const r = repo({ docsPaths: ['specs/**'] });
    const [a, b] = change(r, ['README.md']);
    assert.equal(run(r, a, b).status, 1);
    const [c, d] = change(r, ['specs/y.md']);
    assert.equal(run(r, c, d).status, 0);
    const off = mkdtempSync(join(tmpdir(), 'docs-only-off-'));
    git(off, 'init', '-q');
    assert.equal(spawnSync(TOOL, ['HEAD', 'HEAD'], { cwd: off, env: { ...process.env, CLAUDE_PROJECT_DIR: '' } }).status, 2);
  });
  it('#49: the not-docs-only path is escaped (no raw ESC, zero-width or bidi characters reach the terminal)', () => {
    const raw = /[\x1b\u200b\u202e]/;
    const r = repo();
    const [a, b] = change(r, ['src/a\x1b[31m\u200b\u202ex\\y.ts']);
    const res = run(r, a, b);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, 'not docs-only: src/a\\x1b[31m\\u{200b}\\u{202e}x\\\\y.ts\n');
    assert.doesNotMatch(res.stdout + res.stderr, raw);
  });
  it('#49: the risk message escapes the path harness-is-risk-path printed', () => {
    const raw = /[\x1b\u200b\u202e]/;
    const r = repo();
    const [c, d] = change(r, ['docs/payments/a\u202e\u200b\x1b.md']);
    const risk = run(r, c, d);
    assert.equal(risk.status, 1);
    assert.equal(risk.stdout, 'not docs-only: docs/payments/a\\u{202e}\\u{200b}\\x1b.md is on the risk-path list\n');
    assert.doesNotMatch(risk.stdout + risk.stderr, raw);
  });
  it('#53: the risk message names the whole first match when it holds a newline', () => {
    // docs/*/*.md: `*` spans a newline, so the path is a docs path and reaches the risk check.
    const r = repo({ docsPaths: ['docs/*/*.md'] });
    const [c, d] = change(r, ['docs/payments/a\nb.md', 'docs/payments/z.md']);
    const risk = run(r, c, d);
    assert.equal(risk.status, 1);
    assert.equal(risk.stdout, 'not docs-only: docs/payments/a\\x0ab.md is on the risk-path list\n');
  });
  it('#49: the cannot-diff message escapes the refs it was given', () => {
    const r = repo();
    const res = run(r, 'main\x1b[31m\u202e\\x', head(r));
    assert.equal(res.status, 2);
    assert.equal(res.stderr, `harness-docs-only: cannot diff main\\x1b[31m\\u{202e}\\\\x..${head(r)}\n`);
    assert.doesNotMatch(res.stdout + res.stderr, /[\x1b\u202e]/);
  });
  it('--self-check passes', () => assert.equal(spawnSync(TOOL, ['--self-check']).status, 0));
});
