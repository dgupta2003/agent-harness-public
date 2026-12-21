// guard-write.sh strict_only(): the risk list's last line counts with or without a trailing newline (#28).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'hooks', 'guard-write.sh');
let tmp = '';

// A project whose risk list is `list` verbatim; steer files say RISK / STRICT.
const project = (name, list) => {
  const root = join(tmp, name);
  mkdirSync(join(root, '.claude'), { recursive: true });
  writeFileSync(
    join(root, '.claude', 'harness.json'),
    JSON.stringify({
      prefix: 'acme',
      trunk: 'main',
      riskPaths: '.claude/risk-list',
      guardWrite: { steer: { risk: '.claude/steer-risk.md', strict: '.claude/steer-strict.md' } },
    })
  );
  writeFileSync(join(root, '.claude', 'risk-list'), list);
  writeFileSync(join(root, '.claude', 'steer-risk.md'), 'RISK NOTE\n');
  writeFileSync(join(root, '.claude', 'steer-strict.md'), 'STRICT NOTE\n');
  return root;
};
const steer = (root, rel) => {
  const r = spawnSync('bash', [HOOK], {
    cwd: root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: JSON.stringify({ tool_input: { file_path: join(root, rel) } }),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
};

before(() => (tmp = mkdtempSync(join(tmpdir(), 'harness-guard-write-'))));
after(() => rmSync(tmp, { recursive: true, force: true }));

describe('guard-write strict_only: last risk-list line', () => {
  for (const eol of ['', '\n']) {
    const tag = eol ? 'with' : 'without';
    it(`a strict-only last line ${tag} a trailing newline gets the strict note`, () => {
      const root = project(`strict-${tag}`, `src/pay/*\n# @strict-paths\nsrc/auth/*${eol}`);
      assert.equal(steer(root, 'src/auth/login.ts'), 'STRICT NOTE');
      assert.equal(steer(root, 'src/pay/charge.ts'), 'RISK NOTE');
      assert.equal(steer(root, 'README.md'), '');
    });

    it(`a path in both sections stays risk when the strict last line is ${tag} a trailing newline`, () => {
      const root = project(`both-${tag}`, `src/*\n# @strict-paths\nsrc/auth/*${eol}`);
      assert.equal(steer(root, 'src/auth/login.ts'), 'RISK NOTE');
    });
  }
});
