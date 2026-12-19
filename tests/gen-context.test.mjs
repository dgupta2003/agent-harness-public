import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'bin', 'harness-gen-context');
const project = (config = {}) => {
  const d = mkdtempSync(join(tmpdir(), 'gen-ctx-'));
  mkdirSync(join(d, '.claude'));
  writeFileSync(join(d, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 'main', ...config }));
  writeFileSync(join(d, '.context.md'), '# L\n## Phase 1 — a\nx\n');
  spawnSync('git', ['init', '-q'], { cwd: d });
  return d;
};
const run = (d) => spawnSync(TOOL, [], { cwd: d, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });

describe('harness-gen-context output dir safety (security review)', () => {
  it('refuses a contextDir symlinked outside the project and leaves the target alone', () => {
    const d = project();
    const outside = mkdtempSync(join(tmpdir(), 'victim-'));
    writeFileSync(join(outside, 'victim.md'), 'keep');
    symlinkSync(outside, join(d, '.claude', 'context'));
    const r = run(d);
    assert.notEqual(r.status, 0);
    assert.deepEqual(readdirSync(outside), ['victim.md']);
    assert.equal(readFileSync(join(outside, 'victim.md'), 'utf8'), 'keep');
  });
  it('removes only its own generated fragments; anything else in the folder survives', () => {
    const d = project();
    const ctx = join(d, '.claude', 'context');
    mkdirSync(ctx);
    writeFileSync(join(ctx, 'notes.md'), 'mine');
    writeFileSync(join(ctx, 'phase-99.md'), '<!-- GENERATED from .context.md — x -->\nold\n');
    assert.equal(run(d).status, 0);
    assert.ok(existsSync(join(ctx, 'notes.md')));
    assert.ok(!existsSync(join(ctx, 'phase-99.md')));
    assert.ok(existsSync(join(ctx, 'INDEX.md')));
  });
  it('never writes through a symlinked fragment file', () => {
    const d = project();
    const ctx = join(d, '.claude', 'context');
    mkdirSync(ctx);
    const outside = mkdtempSync(join(tmpdir(), 'victim-'));
    writeFileSync(join(outside, 'target.txt'), 'keep');
    symlinkSync(join(outside, 'target.txt'), join(ctx, 'INDEX.md'));
    const r = run(d);
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(join(outside, 'target.txt'), 'utf8'), 'keep');
  });
  it('refuses contextDir that is the root, escapes it, or sits in .git', () => {
    for (const contextDir of ['.', '..', '../x', '/tmp/x', '.git/x']) {
      const r = run(project({ contextDir }));
      assert.notEqual(r.status, 0, contextDir);
    }
  });
});
