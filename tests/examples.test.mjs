// The shipped example settings must pass the plugin's own project audit, and keep the hardening keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const AUDIT = join(root, 'plugins/harness/bin/harness-audit');
const settingsOf = (name) => JSON.parse(readFileSync(join(root, 'examples/.claude', name), 'utf8'));
const EDIT_DENIES = [
  'Edit(/.claude/harness.json)',
  'Edit(/.claude/risk-paths)',
  'Edit(/.claude/rules/steer-risk.md)',
  'Edit(/.claude/rules/steer-strict.md)',
  'Edit(/.githooks/**)',
  // the SessionStart tripwire hook runs scripts/harness/ outside any sandbox
  'Edit(/scripts/harness/**)',
];

const audit = (profile) => {
  const dir = mkdtempSync(join(tmpdir(), 'examples-'));
  cpSync(join(root, 'examples/.claude'), join(dir, '.claude'), { recursive: true });
  if (profile) copyFileSync(join(dir, '.claude', profile), join(dir, '.claude', 'settings.json'));
  writeFileSync(join(dir, 'AGENTS.md'), '# stub\n');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const r = spawnSync(process.execPath, [AUDIT, '--project-only', '--json'], {
    cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8',
  });
  return { r, checks: JSON.parse(r.stdout).checks };
};

for (const [label, profile] of [['settings.json', null], ['settings.hardened.json', 'settings.hardened.json']]) {
  test(`examples ${label} passes harness-audit --project-only`, () => {
    const { r, checks } = audit(profile);
    assert.deepEqual(checks.filter((c) => !c.pass).map((c) => c.id), []);
    assert.equal(r.status, 0);
  });

  test(`examples ${label} is strict JSON with Edit denies and a version pin`, () => {
    const s = settingsOf(label);
    for (const d of EDIT_DENIES) assert.ok(s.permissions.deny.includes(d), d);
    assert.match(s.extraKnownMarketplaces['agent-harness'].source.ref, /^v\d+\.\d+\.\d+$/);
  });
}

test('examples settings.hardened.json turns the sandbox on and fails closed', () => {
  const { sandbox } = settingsOf('settings.hardened.json');
  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.equal(sandbox.failIfUnavailable, true);
  for (const p of ['.claude/harness.json', '.claude/risk-paths', '.claude/rules/steer-risk.md',
    '.claude/rules/steer-strict.md', '.githooks/**', '.env', 'scripts/harness/**'])
    assert.ok(sandbox.filesystem.denyWrite.includes(p), p);
});
