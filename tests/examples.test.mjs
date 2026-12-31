// The shipped example settings must pass the plugin's own project audit, and keep the hardening keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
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
  rmSync(dir, { recursive: true, force: true });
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
    '.claude/rules/steer-strict.md', '.githooks/**', '.env', '.env*', 'scripts/harness/**'])
    assert.ok(sandbox.filesystem.denyWrite.includes(p), p);
});

test('README Hardening says how to apply the hardened profile and the .env* platform limit', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8').replace(/\s+/g, ' ');
  const h = readme.slice(readme.indexOf('## Hardening'), readme.indexOf('## Layout'));
  // Copy over settings.json: a `--settings <file>` source anchors `/path` rules at the file's own directory,
  // so the profile's Edit denies would protect `.claude/.claude/...` instead.
  assert.match(h, /copy it over `\.claude\/settings\.json`/);
  assert.match(h, /--settings[^.]*directory/);
  assert.doesNotMatch(h, /start with `claude --settings/);
  assert.match(h, /`\.env\*`[^.]*macOS/);
  assert.match(h, /allowedDomains/);
  const ex = readFileSync(join(root, 'examples/README.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(ex, /copy it over `settings\.json`/);
  assert.doesNotMatch(ex, /claude --settings/);
});

test('examples pin the marketplace ref to the latest CHANGELOG release (#66)', () => {
  const m = readFileSync(join(root, 'docs/CHANGELOG.md'), 'utf8').match(/^## (\d+\.\d+\.\d+)\b/m);
  assert.ok(m, 'docs/CHANGELOG.md has a "## X.Y.Z" heading');
  for (const label of ['settings.json', 'settings.hardened.json'])
    assert.equal(settingsOf(label).extraKnownMarketplaces['agent-harness'].source.ref, `v${m[1]}`,
      `examples/.claude/${label}: bump the examples' ref to v${m[1]} (the top docs/CHANGELOG.md release)`);
});

test('README Release line says the release PR bumps the examples\' ref (#66)', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(readme.match(/^- Release:.*$/m)?.[0] ?? '', /examples/);
});
