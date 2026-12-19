import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'bin', 'harness-tripwire');
const ID = 'harness@agent-harness';

function setup({ harness, installed, userEnabled, projectEnabled }) {
  const t = mkdtempSync(join(tmpdir(), 'tripwire-'));
  const root = join(t, 'proj');
  const home = join(t, 'home');
  mkdirSync(join(root, '.claude'), { recursive: true });
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
  if (harness) writeFileSync(join(root, '.claude', 'harness.json'), JSON.stringify(harness));
  if (installed)
    writeFileSync(
      join(home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { [ID]: [{ scope: 'user', version: installed }] } })
    );
  if (userEnabled !== undefined)
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { [ID]: userEnabled } }));
  if (projectEnabled !== undefined)
    writeFileSync(join(root, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { [ID]: projectEnabled } }));
  const r = spawnSync(TOOL, [], { env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8' });
  return { status: r.status, out: r.stdout };
}
const H = { prefix: 'p', trunk: 'main', minVersion: '0.3.0' };

describe('harness-tripwire', () => {
  it('silent when the project has no harness.json or no minVersion', () => {
    assert.deepEqual(setup({}), { status: 0, out: '' });
    assert.deepEqual(setup({ harness: { prefix: 'p', trunk: 'main' } }), { status: 0, out: '' });
  });
  it('silent when installed, enabled and new enough', () => {
    assert.deepEqual(setup({ harness: H, installed: '0.3.0', userEnabled: true }), { status: 0, out: '' });
  });
  it('warns loudly when not installed, too old, or disabled (project beats user)', () => {
    for (const o of [
      { harness: H },
      { harness: H, installed: '0.2.0' },
      { harness: H, installed: '0.3.0', userEnabled: false },
      { harness: H, installed: '0.3.0', userEnabled: true, projectEnabled: false },
    ]) {
      const r = setup(o);
      assert.equal(r.status, 0);
      assert.match(r.out, /HARNESS NOT ACTIVE/, JSON.stringify(o));
    }
    // project enabling overrides a user-level disable
    assert.equal(setup({ harness: H, installed: '0.3.0', userEnabled: false, projectEnabled: true }).out, '');
  });
  it('invalid harness.json is reported', () => {
    const t = setup({ harness: { prefix: 'p' } });
    assert.match(t.out, /HARNESS CONFIG INVALID/);
  });
});

describe('harness-tripwire reads a directory marketplace in place (false alarm in a pilot, 2026-12-18)', () => {
  // Claude Code loads a "directory" marketplace's plugin from that folder, whatever version the stale
  // installed_plugins.json record (and its cache path) says. A "github" marketplace loads the cached copy.
  function setupDir(sourceKind) {
    const t = mkdtempSync(join(tmpdir(), 'tripwire-dir-'));
    const root = join(t, 'proj');
    const home = join(t, 'home');
    const mkt = join(t, 'agent-harness');
    mkdirSync(join(root, '.claude'), { recursive: true });
    mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
    mkdirSync(join(mkt, '.claude-plugin'), { recursive: true });
    mkdirSync(join(mkt, 'plugins', 'harness', '.claude-plugin'), { recursive: true });
    writeFileSync(join(root, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 'main', minVersion: '0.5.1' }));
    writeFileSync(join(mkt, '.claude-plugin', 'marketplace.json'),
      JSON.stringify({ name: 'agent-harness', plugins: [{ name: 'harness', source: './plugins/harness' }] }));
    writeFileSync(join(mkt, 'plugins', 'harness', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'harness', version: '0.5.2' }));
    writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({
      version: 2,
      plugins: { [ID]: [{ scope: 'user', version: '0.4.0', installPath: join(home, 'cache', '0.4.0') }] },
    }));
    writeFileSync(join(home, '.claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({
      'agent-harness': {
        source: sourceKind === 'directory' ? { source: 'directory', path: mkt } : { source: 'github', repo: 'o/agent-harness' },
        installLocation: mkt,
      },
    }));
    const r = spawnSync(TOOL, [], { env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8' });
    return { status: r.status, out: r.stdout };
  }
  it('directory marketplace: the folder manifest (0.5.2) counts, so no false alarm', () => {
    assert.deepEqual(setupDir('directory'), { status: 0, out: '' });
  });
  it('github marketplace: the cached install (0.4.0) still counts, so it still warns', () => {
    assert.match(setupDir('github').out, /HARNESS NOT ACTIVE: .*0\.4\.0/);
  });
});
