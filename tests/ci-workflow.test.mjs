// CI installs one exact Claude Code version, so `claude plugin validate` cannot change under a green PR.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CI = join(dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'ci.yml');
// Floor: the hooks.json "onFailure" key (hook failure policy) needs Claude Code 2.1.295+.
const FLOOR = [2, 1, 295];

it('ci.yml installs @anthropic-ai/claude-code at an exact version at or above the floor', () => {
  const lines = readFileSync(CI, 'utf8').split('\n')
    .filter((l) => !l.trim().startsWith('#') && l.includes('@anthropic-ai/claude-code'));
  assert.equal(lines.length, 1, `expected one install line, got: ${lines.join(' | ')}`);
  const m = lines[0].match(/^\s*- run: npm install -g @anthropic-ai\/claude-code@(\d+)\.(\d+)\.(\d+)\s*$/);
  assert.ok(m, `install line must end in an exact x.y.z version: ${lines[0].trim()}`);
  const v = m.slice(1).map(Number);
  const cmp = v.map((n, i) => n - FLOOR[i]).find((d) => d !== 0) ?? 0;
  assert.ok(cmp >= 0, `${v.join('.')} is below ${FLOOR.join('.')}`);
});
