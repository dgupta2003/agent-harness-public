// Port of the 'harness audit' describe block of the original project's harness test
// (harness-model-split S1-S3), run against the plugin's bin/harness-audit.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const AUDIT = new URL('../plugins/harness/bin/harness-audit', import.meta.url).pathname;
// A directory with no .claude/harness.json: the audit checks the plugin only.
const run = (args, dir = mkdtempSync(join(tmpdir(), 'harness-audit-'))) =>
  spawnSync(process.execPath, [AUDIT, ...args], {
    cwd: dir,
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: 'utf8',
  });

describe('harness audit', () => {
  it('[harness-model-split-S1] model-routing self-check fixtures', () => {
    const r = run(['--self-check']);
    assert.equal(r.stderr, '');
    assert.equal(r.status, 0);
    assert.match(r.stdout, /modelRouting self-check OK/);
  });

  it('[harness-model-split-S3] code-review shape + no-checkout self-check fixtures', () => {
    const r = run(['--self-check']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /codeReviewShape self-check OK/);
    assert.match(r.stdout, /noCheckout self-check OK/);
  });

  it('[harness-model-split-S2] full audit on the plugin exits 0', () => {
    const r = run(['--json']);
    const { checks } = JSON.parse(r.stdout);
    assert.deepEqual(checks.filter((c) => !c.pass).map((c) => c.id), []);
    assert.equal(r.status, 0);
    for (const id of ['model routing', 'code-review shape', 'reviewers read-only', 'branch recipe'])
      assert.ok(checks.some((c) => c.id.startsWith(id)), id);
  });

  it('an invalid project harness.json fails closed as a project check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-audit-'));
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude', 'harness.json'), '{');
    const r = run(['--json'], dir);
    const { checks } = JSON.parse(r.stdout);
    assert.deepEqual(
      checks.filter((c) => c.category === 'Project').map((c) => [c.id, c.pass]),
      [['project harness.json valid', false]]
    );
    assert.ok(r.status >= 1);
  });
});

describe('harness-audit --project-only (vendored copy, as pre-push runs it)', () => {
  it('audits only the project when run from a vendored scripts/harness/ copy', async () => {
    const { mkdtempSync, mkdirSync, cpSync, writeFileSync, symlinkSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { spawnSync } = await import('node:child_process');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const plugin = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness');
    const root = mkdtempSync(join(tmpdir(), 'vendored-'));
    mkdirSync(join(root, 'scripts'), { recursive: true });
    cpSync(join(plugin, 'bin'), join(root, 'scripts', 'harness'), { recursive: true });
    cpSync(join(plugin, 'package.json'), join(root, 'scripts', 'harness', 'package.json'));
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 'main' }));
    writeFileSync(join(root, '.claude', 'risk-paths'), 'src/pay/*\n');
    writeFileSync(join(root, 'AGENTS.md'), '# a\n');
    writeFileSync(
      join(root, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { deny: ['Bash(git push --force*)', 'Bash(rm -rf *)', 'Read(./.env*)'] } })
    );
    spawnSync('git', ['init', '-q'], { cwd: root });
    // Every vendored tool's self-check must pass outside the plugin layout (CI runs them all there).
    for (const f of (await import('node:fs')).readdirSync(join(root, 'scripts', 'harness'))) {
      if (!f.startsWith('harness-')) continue;
      const r = spawnSync(join(root, 'scripts', 'harness', f), ['--self-check'], { cwd: root, encoding: 'utf8' });
      assert.equal(r.status, 0, `${f} --self-check from a vendored copy: ${r.stderr}`);
    }
    const tool = join(root, 'scripts', 'harness', 'harness-audit');
    const ok = spawnSync(tool, ['--project-only', '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
    const { checks } = JSON.parse(ok.stdout);
    assert.ok(checks.length > 0 && checks.every((c) => c.category === 'Project'));
    assert.equal(ok.status, 0, ok.stdout);
    // and it still fails closed on a broken project
    writeFileSync(join(root, '.claude', 'settings.json'), '{}');
    assert.notEqual(spawnSync(tool, ['--project-only'], { cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: '' } }).status, 0);
  });
});
