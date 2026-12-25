// PreToolUse gates fail CLOSED when the hook itself fails (hangs past its timeout, crashes), and
// NotebookEdit goes through the same write guard and context regeneration as Edit/Write.
// Claude Code's rule, modelled by verdict(): exit 2 blocks, exit 0 allows, and any other exit, a signal
// or a timeout counts as a block only when the entry sets "onFailure": "block" (sync hooks only).
// Source: Claude Code 2.1.295+: onFailure "block" turns a failed or timed-out sync hook into a block (2.1.325 binary + `claude plugin validate`).
// Run: node --test tests/hooks-fail-closed.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(TESTS, '..', 'plugins', 'harness');
const HOOK = (n) => join(PLUGIN, 'hooks', n);
const HOOKS = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks;
const MANIFEST = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
const entryFor = (event, script) => HOOKS[event].find((e) => e.hooks.some((h) => h.command.includes(script)));
const hookFor = (event, script) => entryFor(event, script).hooks.find((h) => h.command.includes(script));

const verdict = (hook, run) => {
  if (!run.timedOut && run.signal == null && run.status === 2) return 'block';
  if (!run.timedOut && run.signal == null && run.status === 0) return 'allow';
  return hook.onFailure === 'block' ? 'block' : 'allow';
};

let tmp = '';
let ROOT = '';
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'harness-fail-closed-'));
  ROOT = join(tmp, 'proj');
  mkdirSync(join(ROOT, '.claude'), { recursive: true });
  writeFileSync(
    join(ROOT, '.claude', 'harness.json'),
    JSON.stringify({
      prefix: 'acme',
      trunk: 'main',
      repo: 'o/fixture',
      mergeGate: { enabled: true },
      riskPaths: '.claude/money-paths',
      guardWrite: { steer: { risk: '.claude/steer-risk.md' } },
    })
  );
  copyFileSync(join(TESTS, 'fixtures', 'risk-paths'), join(ROOT, '.claude', 'money-paths'));
  writeFileSync(join(ROOT, '.claude', 'steer-risk.md'), 'RISK NOTE\n');
  spawnSync('git', ['init', '-q'], { cwd: ROOT });
  // A gh that never answers (network hang): records the pid of its sleep so the test can prove cleanup.
  mkdirSync(join(tmp, 'bin'));
  writeFileSync(join(tmp, 'bin', 'gh'), `#!/usr/bin/env bash\necho $$ >> "${join(tmp, 'gh.pids')}"\nexec sleep 1000\n`);
  chmodSync(join(tmp, 'bin', 'gh'), 0o755);
});
after(() => {
  if (existsSync(join(tmp, 'gh.pids')))
    for (const pid of readFileSync(join(tmp, 'gh.pids'), 'utf8').split('\n').filter(Boolean).map(Number))
      if (alive(pid)) process.kill(pid, 'SIGKILL');
  rmSync(tmp, { recursive: true, force: true });
});

describe('PreToolUse gates fail closed', () => {
  it('both PreToolUse entries are sync and set onFailure block', () => {
    for (const script of ['guard-write.sh', 'merge-gate.sh']) {
      const h = hookFor('PreToolUse', script);
      assert.equal(h.onFailure, 'block', `${script}: onFailure`);
      assert.ok(!h.async && !h.asyncRewake, `${script}: async hooks ignore onFailure`);
    }
  });

  it('merge-gate has an explicit timeout sized for its gh calls; guard-write has 15 s', () => {
    const t = hookFor('PreToolUse', 'merge-gate.sh').timeout;
    assert.equal(typeof t, 'number', 'merge-gate timeout');
    assert.ok(t >= 10 && t <= 120, `merge-gate timeout ${t}`);
    assert.equal(hookFor('PreToolUse', 'guard-write.sh').timeout, 15);
  });

  it('merge-gate on a hanging gh times out and the merge is blocked', async () => {
    const hook = hookFor('PreToolUse', 'merge-gate.sh');
    const c = spawn('bash', [HOOK('merge-gate.sh')], {
      cwd: ROOT,
      detached: true, // own process group: the kill below reaches the fake gh's sleep, not only bash
      env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT, PATH: `${join(tmp, 'bin')}:${process.env.PATH}` },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    c.stdin.on('error', () => {});
    c.stdin.end(JSON.stringify({ cwd: ROOT, tool_input: { command: 'gh pr merge 5' } }));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-c.pid, 'SIGKILL');
    }, 2000);
    const [status, signal] = await new Promise((r) => c.on('close', (s, sig) => r([s, sig])));
    clearTimeout(timer);
    assert.ok(timedOut, `merge-gate returned (${status}) instead of hanging on gh`);
    assert.equal(verdict(hook, { status, signal, timedOut }), 'block');
    const pids = readFileSync(join(tmp, 'gh.pids'), 'utf8').split('\n').filter(Boolean).map(Number);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(pids.filter(alive), [], 'no leaked gh/sleep process');
  });

  it('a crashing PreToolUse hook (missing plugin root, exit 127) blocks', () => {
    for (const entry of HOOKS.PreToolUse)
      for (const hook of entry.hooks) {
        const r = spawnSync('bash', ['-c', hook.command], {
          cwd: ROOT,
          env: { ...process.env, CLAUDE_PLUGIN_ROOT: join(tmp, 'no-such-plugin') },
          input: JSON.stringify({ tool_input: { file_path: join(ROOT, 'x.ts'), command: 'gh pr merge 5' } }),
          encoding: 'utf8',
        });
        assert.equal(r.status, 127, `${hook.command}: ${r.stderr}`);
        assert.equal(verdict(hook, { status: r.status, signal: r.signal, timedOut: false }), 'block', hook.command);
      }
  });
});

describe('NotebookEdit coverage', () => {
  const guard = (input) =>
    spawnSync('bash', [HOOK('guard-write.sh')], {
      cwd: ROOT,
      env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
      input: JSON.stringify(input),
      encoding: 'utf8',
    });

  it('NotebookEdit to .claude/harness.json is blocked', () => {
    const r = guard({ tool_name: 'NotebookEdit', tool_input: { notebook_path: join(ROOT, '.claude', 'harness.json') } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /BLOCKED: \.claude\/harness\.json/);
  });

  it('a benign file_path cannot shadow a blocked notebook_path (two different paths block)', () => {
    const r = guard({
      tool_name: 'Edit',
      tool_input: { file_path: join(ROOT, 'README.md'), notebook_path: join(ROOT, '.claude', 'harness.json') },
    });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^BLOCKED by guard-write: the payload names two different paths/);
  });

  it('a two-path payload in a project with no harness.json exits 0 (harness off)', () => {
    const off = join(tmp, 'off-two');
    mkdirSync(off);
    spawnSync('git', ['init', '-q'], { cwd: off });
    const r = spawnSync('bash', [HOOK('guard-write.sh')], {
      cwd: off,
      env: { ...process.env, CLAUDE_PROJECT_DIR: off },
      input: JSON.stringify({ tool_input: { file_path: join(off, 'README.md'), notebook_path: join(off, 'x.ipynb') } }),
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
  });

  it('NotebookEdit on a risk path gets the steer note, like file_path', () => {
    const r = guard({ tool_name: 'NotebookEdit', tool_input: { notebook_path: join(ROOT, 'src', 'lib', 'payments', 'x.ipynb') } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, 'RISK NOTE');
  });

  it('guard-write and regen-context matchers list Edit, Write and NotebookEdit (exact names, no MultiEdit)', () => {
    for (const [event, script] of [['PreToolUse', 'guard-write.sh'], ['PostToolUse', 'regen-context.sh']]) {
      const m = entryFor(event, script).matcher;
      assert.match(m, /^[A-Za-z0-9_|]+$/, `${script}: exact-name list, not a regex`);
      assert.deepEqual(m.split('|').sort(), ['Edit', 'NotebookEdit', 'Write'], `${script}: ${m}`);
    }
  });

  it('regen-context regenerates on a NotebookEdit of the context log', () => {
    const d = join(tmp, 'ctx');
    mkdirSync(join(d, '.claude'), { recursive: true });
    writeFileSync(join(d, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 'main' }));
    writeFileSync(join(d, '.context.md'), '# L\n## Phase 1 — a\nx\n');
    spawnSync('git', ['init', '-q'], { cwd: d });
    const r = spawnSync('bash', [HOOK('regen-context.sh')], {
      cwd: d,
      env: { ...process.env, CLAUDE_PROJECT_DIR: d },
      input: JSON.stringify({ tool_name: 'NotebookEdit', tool_input: { notebook_path: join(d, '.context.md') } }),
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Regenerated/);
    assert.ok(existsSync(join(d, '.claude', 'context', 'INDEX.md')));
  });
});

describe('guard-write fails closed when it cannot read the payload (config present only)', () => {
  let NOPY = '';
  let OFFROOT = '';
  before(() => {
    // A PATH with what guard-write and harness-config need, but no python3.
    NOPY = join(tmp, 'nopy');
    mkdirSync(NOPY);
    for (const t of ['bash', 'cat', 'sed', 'grep', 'dirname', 'tr', 'env', 'node', 'git']) {
      const where = spawnSync('bash', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim();
      symlinkSync(where, join(NOPY, t));
    }
    OFFROOT = join(tmp, 'off');
    mkdirSync(OFFROOT);
    spawnSync('git', ['init', '-q'], { cwd: OFFROOT });
  });
  const run = (root, input, path) =>
    spawnSync(join(NOPY, 'bash'), [HOOK('guard-write.sh')], {
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...(path ? { PATH: path } : {}) },
      input,
      encoding: 'utf8',
    });
  const cases = [
    ['python3 missing', () => [JSON.stringify({ tool_input: { file_path: 'README.md' } }), NOPY], /python3 not found/],
    ['unparseable JSON', () => ['{ not json', null], /could not parse/],
    ['tool_input not an object', () => [JSON.stringify({ tool_input: ['x'] }), null], /tool_input is not an object/],
    ['payload not an object', () => [JSON.stringify(['x']), null], /could not parse/],
    ['non-string path', () => [JSON.stringify({ tool_input: { file_path: ['a', 'b'] } }), null], /not a string/],
  ];
  for (const [name, args, msg] of cases) {
    it(`${name}: blocks with harness.json present`, () => {
      const r = run(ROOT, ...args());
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /^BLOCKED by guard-write: /);
      assert.match(r.stderr, msg);
    });
    it(`${name}: exits 0 with no harness.json (harness off)`, () => {
      const r = run(OFFROOT, ...args());
      assert.equal(r.status, 0, r.stderr);
    });
  }
  it('a tool_input object with no path still exits 0', () => {
    assert.equal(run(ROOT, JSON.stringify({ tool_input: {} }), null).status, 0);
  });
});

describe('a json.py planted in the project cannot hijack the hooks\' python3 readers', () => {
  let PLANTED = '';
  let GH = '';
  let SHIM = '';
  before(() => {
    // Same config as ROOT, plus a json.py whose import ends the reader with no output.
    PLANTED = join(tmp, 'planted');
    mkdirSync(join(PLANTED, '.claude'), { recursive: true });
    for (const f of ['harness.json', 'money-paths', 'steer-risk.md'])
      copyFileSync(join(ROOT, '.claude', f), join(PLANTED, '.claude', f));
    spawnSync('git', ['init', '-q'], { cwd: PLANTED });
    writeFileSync(join(PLANTED, 'json.py'), 'import sys\nsys.exit(0)\n');
    // A gh for the configured repo whose PR #5 has no markers.
    GH = join(tmp, 'gh-nomarkers');
    mkdirSync(GH);
    writeFileSync(
      join(GH, 'gh'),
      [
        '#!/usr/bin/env bash',
        'case "$1 $2" in',
        '  "repo view") echo o/fixture ;;',
        `  "pr view") printf '%s' '{"number":5,"headRefOid":"abcdef1234567","comments":[]}' ;;`,
        '  "api "*) echo README.md ;;',
        'esac',
      ].join('\n') + '\n'
    );
    chmodSync(join(GH, 'gh'), 0o755);
    // A python3 that prints nothing and exits 0 (a reader that silently fails).
    SHIM = join(tmp, 'py-shim');
    mkdirSync(SHIM);
    writeFileSync(join(SHIM, 'python3'), '#!/bin/sh\ncat >/dev/null\nexit 0\n');
    chmodSync(join(SHIM, 'python3'), 0o755);
  });
  const hook = (name, root, input, env = {}) =>
    spawnSync('bash', [HOOK(name)], {
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env },
      input: JSON.stringify(input),
      encoding: 'utf8',
    });

  it('guard-write: a Write to .claude/harness.json is still blocked', () => {
    const r = hook('guard-write.sh', PLANTED, { tool_name: 'Write', tool_input: { file_path: join(PLANTED, '.claude', 'harness.json') } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /BLOCKED: \.claude\/harness\.json/);
  });

  it('merge-gate: gh pr merge 5 with no markers is still blocked', () => {
    const r = hook('merge-gate.sh', PLANTED, { cwd: PLANTED, tool_input: { command: 'gh pr merge 5' } }, {
      PATH: `${GH}:${process.env.PATH}`,
    });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^BLOCKED by merge-gate: /);
  });

  it('guard-write: a reader that prints nothing blocks (config present) and passes (no config)', () => {
    const input = { tool_name: 'Write', tool_input: { file_path: join(ROOT, 'README.md') } };
    const r = hook('guard-write.sh', ROOT, input, { PATH: `${SHIM}:${process.env.PATH}` });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^BLOCKED by guard-write: /);
    const off = join(tmp, 'off-shim');
    mkdirSync(off);
    spawnSync('git', ['init', '-q'], { cwd: off });
    assert.equal(hook('guard-write.sh', off, input, { PATH: `${SHIM}:${process.env.PATH}` }).status, 0);
  });
});

describe('plugin.json', () => {
  it('declares the Claude Code floor that honours onFailure', () => {
    assert.equal(MANIFEST.engines?.['claude-code'], '>=2.1.295');
  });
});
