// Every plugins/harness/bin tool: its --self-check passes, and a smoke run in a throwaway project.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, symlinkSync, cpSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness', 'bin');
const TOOLS = readdirSync(BIN).filter((f) =>
  readFileSync(join(BIN, f), 'utf8').includes('--self-check')
);

// CLAUDE_PROJECT_DIR from a surrounding session must not leak into the fixtures.
const baseEnv = { ...process.env, CLAUDE_PROJECT_DIR: '' };
const run = (tool, args, cwd, env = {}) =>
  spawnSync(join(BIN, tool), args, { cwd, encoding: 'utf8', env: { ...baseEnv, ...env } });

function project({ config = { prefix: 'acme', trunk: 'staging' } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-bin-'));
  execFileSync('git', ['init', '-q', dir]);
  if (config) {
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude', 'harness.json'), JSON.stringify(config));
  }
  return dir;
}
const put = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

describe('self-checks', () => {
  test('every tool with logic has one', () => {
    for (const t of [
      'harness-gen-context',
      'harness-marker',
      'harness-scenario-check',
      'harness-spec-advisor-check',
      'harness-worktree-gc',
      'harness-cost-report',
      'harness-audit-gate',
      'harness-preflight',
    ])
      assert.ok(TOOLS.includes(t), t);
  });
  for (const t of TOOLS) {
    test(t, () => {
      const r = run(t, ['--self-check'], tmpdir());
      assert.equal(r.status, 0, r.stderr);
    });
  }
});

describe('harness off (no harness.json)', () => {
  const dir = project({ config: null });
  for (const [t, code] of [
    ['harness-worktree-gc', 0],
    ['harness-gen-context', 0],
    ['harness-scenario-check', 2],
    ['harness-spec-advisor-check', 2],
    ['harness-audit-gate', 2],
    ['harness-marker', 2],
  ]) {
    test(`${t} exits ${code}`, () => {
      const args = t === 'harness-marker' ? ['1', 'qa', '--body-file', '/dev/null'] : [];
      const r = run(t, args, dir);
      assert.equal(r.status, code, r.stderr);
      assert.match(r.stderr, /^harness off: no \.claude\/harness\.json\n$/);
    });
  }
  test('invalid harness.json fails closed with 2', () => {
    const bad = project({ config: { prefix: 'acme' } });
    for (const t of ['harness-scenario-check', 'harness-worktree-gc', 'harness-gen-context']) {
      const r = run(t, [], bad);
      assert.equal(r.status, 2, t);
      assert.match(r.stderr, /missing trunk/, t);
    }
  });
});

describe('smoke runs', () => {
  test('gen-context writes fragments, INDEX and TEMPLATE into contextDir', () => {
    const dir = project();
    put(dir, '.context.md', '# Log\n## Phase 1 — a\nfirst\n### Problem\n## Notes\nn\n');
    const r = run('harness-gen-context', [], join(dir, '.claude'));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /wrote 2 fragments \+ INDEX\.md .* to \.claude\/context\//);
    const out = join(dir, '.claude', 'context');
    assert.deepEqual(readdirSync(out).sort(), ['INDEX.md', 'TEMPLATE.md', 'notes.md', 'phase-01.md']);
    assert.match(readFileSync(join(out, 'TEMPLATE.md'), 'utf8'), /### Problem/);
    const custom = project({ config: { prefix: 'p', trunk: 't', contextSource: 'LOG.md', contextDir: 'ctx' } });
    assert.equal(run('harness-gen-context', [], custom).status, 1, 'missing source fails');
    assert.doesNotMatch(run('harness-gen-context', [], custom).stderr, /git-ignored/);
    put(custom, 'LOG.md', '## A\nx\n');
    assert.equal(run('harness-gen-context', [], custom).status, 0);
    assert.ok(existsSync(join(custom, 'ctx', 'a.md')));
  });

  test('scenario-check: due scenario needs a test title', () => {
    const dir = project();
    assert.equal(run('harness-scenario-check', [], dir).status, 0, 'no specs/changes passes');
    put(
      dir,
      'specs/changes/2026-12-01-feat/proposal.md',
      'Status: building (#5)\n\n| ID | WHEN | Check | PR |\n|---|---|---|---|\n| feat-S1 | a | test | 1 |\n'
    );
    const miss = run('harness-scenario-check', [], dir);
    assert.equal(miss.status, 1);
    assert.match(miss.stderr, /feat: feat-S1 has no test/);
    put(dir, 'src/__tests__/a.test.ts', "it('[feat-S1] works', () => {})\n");
    const ok = run('harness-scenario-check', [], join(dir, 'src'));
    assert.equal(ok.status, 0, ok.stderr);
  });

  test('spec-advisor-check: dated spec needs an advisor section', () => {
    const dir = project();
    assert.equal(run('harness-spec-advisor-check', [], dir).status, 0, 'no specs/ passes');
    put(dir, 'specs/2026-12-01-x.md', '# X\n');
    const miss = run('harness-spec-advisor-check', [], dir);
    assert.equal(miss.status, 1);
    assert.match(miss.stderr, /2026-12-01-x\.md/);
    put(dir, 'specs/2026-12-01-x.md', '# X\n## Advisor review\nok\n');
    assert.equal(run('harness-spec-advisor-check', [], dir).status, 0);
  });

  test('spec-advisor-check: new specs need ## Benchmark by default (n/a allowed; plans, older specs exempt)', () => {
    const dir = project();
    const A = '## Advisor review\nok\n';
    put(dir, 'specs/2026-12-20-feat-x.md', `# X\n${A}`);
    put(dir, 'specs/changes/2026-12-20-y/proposal.md', `# Y\n${A}`);
    put(dir, 'specs/2026-12-20-x.plan.md', `# plan\n${A}`);
    put(dir, 'specs/2026-12-01-old-design.md', `# old\n${A}`);
    const miss = run('harness-spec-advisor-check', [], dir);
    assert.equal(miss.status, 1);
    assert.match(miss.stderr, /## Benchmark/);
    assert.match(miss.stderr, /2026-12-20-feat-x\.md/);
    assert.match(miss.stderr, /specs\/changes\/2026-12-20-y\/proposal\.md/);
    assert.doesNotMatch(miss.stderr, /plan\.md|old-design/);
    put(dir, 'specs/2026-12-20-feat-x.md', `# X\n${A}## Benchmark\nSee docs/research/x.md\n`);
    put(dir, 'specs/changes/2026-12-20-y/proposal.md', `# Y\n${A}## Benchmark\nn/a: one-line fix\n`);
    const ok = run('harness-spec-advisor-check', [], dir);
    assert.equal(ok.status, 0, ok.stderr);
  });

  test('spec-advisor-check: benchmark.required false turns the rule off; benchmark.since moves the cutoff', () => {
    const off = project({ config: { prefix: 'p', trunk: 't', benchmark: { required: false } } });
    put(off, 'specs/2026-12-20-feat-x.md', '# X\n## Advisor review\nok\n');
    assert.equal(run('harness-spec-advisor-check', [], off).status, 0);
    const later = project({ config: { prefix: 'p', trunk: 't', benchmark: { since: '2027-01-01' } } });
    put(later, 'specs/2026-12-20-feat-x.md', '# X\n## Advisor review\nok\n');
    assert.equal(run('harness-spec-advisor-check', [], later).status, 0);
  });

  test('spec-advisor-check: no advisor.since checks every dated spec; advisor.since exempts older ones', () => {
    const all = project({ config: { prefix: 'p', trunk: 't', benchmark: { required: false } } });
    put(all, 'specs/2020-01-01-ancient.md', '# old\n');
    const miss = run('harness-spec-advisor-check', [], all);
    assert.equal(miss.status, 1);
    assert.match(miss.stderr, /2020-01-01-ancient\.md/);
    const cut = project({ config: { prefix: 'p', trunk: 't', benchmark: { required: false }, advisor: { since: '2026-10-15' } } });
    put(cut, 'specs/2026-10-14-old.md', '# old\n');
    put(cut, 'specs/changes/2026-10-01-z/proposal.md', '# z\n');
    assert.equal(run('harness-spec-advisor-check', [], cut).status, 0);
    put(cut, 'specs/2026-10-15-new.md', '# new\n');
    assert.equal(run('harness-spec-advisor-check', [], cut).status, 1);
  });

  test('harness-config: repo from any GitHub origin URL form', () => {
    for (const url of ['https://github.com/o/r.git', 'git@github.com:o/r.git', 'ssh://git@github.com/o/r.git',
      'git@github.com-work:o/r.git', 'https://user@github.com/o/r', 'https://github.com/o/r/']) {
      const dir = project({ config: { prefix: 'p', trunk: 't' } });
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
      assert.equal(run('harness-config', ['get', 'repo'], dir).stdout.trim(), 'o/r', url);
    }
  });

  test('harness-config: ssh aliases and GitHub ssh-over-443 still give owner/name (#3)', () => {
    for (const url of ['ssh://git@ssh.github.com:443/o/r.git', 'ssh://git@github.com-work/o/r',
      'git@github.com-work_2:o/r.git', 'https://GitHub.com/o/r', 'git://github.com/o/r',
      'https://x-access-token:ghp_ab_1@github.com/o/r.git', 'https://github.com:443/o/r', 'ssh://git@github.com:22/o/r',
      'https://github.com/o/r.git/', 'http://github.com/o/r', 'git@ssh.github.com:o/r']) {
      const dir = project({ config: { prefix: 'p', trunk: 't' } });
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
      assert.equal(run('harness-config', ['get', 'repo'], dir).stdout.trim(), 'o/r', url);
    }
    const dotted = project({ config: { prefix: 'p', trunk: 't' } });
    execFileSync('git', ['-C', dotted, 'remote', 'add', 'origin', 'git@github.com:o.x/r-y_z.git']);
    assert.equal(run('harness-config', ['get', 'repo'], dotted).stdout.trim(), 'o.x/r-y_z');
    const dotgithub = project({ config: { prefix: 'p', trunk: 't' } });
    execFileSync('git', ['-C', dotgithub, 'remote', 'add', 'origin', 'https://github.com/o/.github']);
    assert.equal(run('harness-config', ['get', 'repo'], dotgithub).stdout.trim(), 'o/.github');
  });

  test('harness-config: repo is empty (gate fails closed) for an origin that is not GitHub (#3)', () => {
    for (const url of ['https://evil.com/o/r.git', 'git@gitlab.com:o/r.git', 'ssh://git@evil.example/o/r',
      'https://github.com.evil.com/o/r', 'git@my-alias:o/r.git', 'r', '/srv/git/o/r.git',
      'https://github.com-evil.com/o/r', 'https://github.com-work/o/r', 'ssh://git@github.com-x.evil.com/o/r',
      'git@github.com-x.evil.com:o/r', 'git@github.com:o/r/extra', 'https://evil.com#@github.com/o/r',
      'https://evil.com?@github.com/o/r', 'git@github.com:o/..', 'git@github.com:./.',
      'https://evil.com\\@github.com/o/r', 'https://github.com/o/r;x', 'git@github.com:o/r@x',
      'https://github.com/o/r%0a', 'https://evil.com;@github.com/o/r',
      'evil:x@github.com:o/r', 'evil.com:x@github.com:o/r', 'x:y@github.com-w:o/r', 'git@github.com:o/.git',
      'ssh://evil.example:%2F@github.com/o/r', 'ssh://x:%40evil.example%2F@github.com/o/r',
      'git://127.0.0.1:%2F@github.com/o/r', 'git://x@github.com/o/r', 'ssh://git:pw@github.com/o/r',
      'https://x-access-token:ghp_a%23b@github.com/o/r.git', 'https://github.com/o%2Fr']) {
      const dir = project({ config: { prefix: 'p', trunk: 't' } });
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
      assert.equal(run('harness-config', ['get', 'repo'], dir).stdout.trim(), '', url);
    }
  });

  // The property behind #3, checked against git itself: every ssh or scp-like origin repoFromUrl accepts
  // makes git connect to a GitHub host. A stub GIT_SSH records the destination git hands to ssh.
  test('harness-config: an accepted ssh origin is one git really sends to GitHub (#3)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-ssh-'));
    const stub = join(dir, 'ssh');
    writeFileSync(stub, '#!/bin/sh\nprintf "%s\\n" "$@" > "$STUB_OUT"\nexit 1\n', { mode: 0o755 });
    const corpus = ['git@github.com:o/r.git', 'ssh://git@github.com:22/o/r', 'ssh://git@ssh.github.com:443/o/r.git',
      'git@github.com-work:o/r', 'ssh://git@github.com-work/o/r', 'github.com:o/r', 'org-name@github.com:o/r',
      'ssh://evil.example:%2F@github.com/o/r', 'ssh://x:%40evil.example%2F@github.com/o/r', 'evil:x@github.com:o/r',
      'ssh://evil.com@github.com/o/r', 'ssh://github.com@evil.com/o/r', 'git@evil.com:github.com/o/r',
      'ssh://git@github.com%2F@evil.com/o/r', 'ssh://[github.com]/o/r', 'ssh://git@github.com:22@evil.com/o/r'];
    const HOST = /^(?:[\w.~-]+@)?(?:(?:ssh\.)?github\.com|github\.com-[\w-]+)$/i;
    let accepted = 0;
    for (const url of corpus) {
      const repo = project({ config: { prefix: 'p', trunk: 't' } });
      execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', url]);
      if (!run('harness-config', ['get', 'repo'], repo).stdout.trim()) continue;
      accepted++;
      const out = join(dir, 'argv');
      writeFileSync(out, '');
      spawnSync('git', ['-C', repo, 'ls-remote', 'origin'], {
        env: { ...baseEnv, GIT_SSH: stub, GIT_SSH_VARIANT: 'ssh', STUB_OUT: out }, encoding: 'utf8',
      });
      const argv = readFileSync(out, 'utf8').split('\n').filter(Boolean);
      const host = argv[argv.findIndex((a) => a.startsWith('git-upload-pack')) - 1];
      assert.match(host ?? '(git refused)', HOST, `${url} -> ssh ${argv.join(' ')}`);
    }
    assert.ok(accepted >= 7, `positive controls accepted (${accepted})`);
  });

  test('harness-config: a since that is not a YYYY-MM-DD date fails closed with 2 (#3)', () => {
    for (const bad of [{ advisor: { since: 'never' } }, { advisor: { since: '9999' } },
      { advisor: { since: 20261015 } }, { advisor: { since: '2026-13-01' } }, { benchmark: { since: '2026-1-5' } },
      { advisor: { since: '2026-02-31' } }, { advisor: { since: null } }, { benchmark: [1] },
      { benchmark: 'never' }, { advisor: 'x' }]) {
      const dir = project({ config: { prefix: 'p', trunk: 't', ...bad } });
      for (const t of ['harness-config', 'harness-spec-advisor-check']) {
        const r = run(t, t === 'harness-config' ? ['get', 'trunk'] : [], dir);
        assert.equal(r.status, 2, `${t} ${JSON.stringify(bad)}`);
        assert.match(r.stderr, /since/, t);
      }
    }
    for (const ok of [{ advisor: { since: '2026-10-15' } }, { advisor: { since: '' } }, {}]) {
      const dir = project({ config: { prefix: 'p', trunk: 't', ...ok } });
      assert.equal(run('harness-config', ['get', 'trunk'], dir).status, 0, JSON.stringify(ok));
    }
  });

  test('harness-config: an unknown or misspelled key fails closed with 2 and names the closest key', () => {
    for (const [extra, msg] of [
      [{ mergegate: { enabled: true } }, 'unknown key mergegate (did you mean mergeGate?)'],
      [{ comands: { test: 'x' } }, 'unknown key comands (did you mean commands?)'],
      [{ mergeGate: { enable: true } }, 'unknown key mergeGate.enable (did you mean mergeGate.enabled?)'],
      [{ guardWrite: { steer: { rsik: 'a.md' } } }, 'unknown key guardWrite.steer.rsik (did you mean guardWrite.steer.risk?)'],
      [{ banner: { status: { header: 'x' } } }, 'unknown key banner.status.header (did you mean banner.status.heading?)'],
      [{ commands: { tset: 'x' } }, 'unknown key commands.tset (did you mean commands.test?)'],
      [{ zzzzzzzz: 1 }, 'unknown key zzzzzzzz'],
    ]) {
      const dir = project({ config: { prefix: 'p', trunk: 't', ...extra } });
      const r = run('harness-config', ['get', 'trunk'], dir);
      assert.equal(r.status, 2, JSON.stringify(extra));
      assert.ok(r.stderr.includes(msg), `${JSON.stringify(extra)}: ${r.stderr}`);
    }
    const noGuess = run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 't', zzzzzzzz: 1 } }));
    assert.doesNotMatch(noGuess.stderr, /did you mean/);
    for (const parent of [{ mergeGate: true }, { commands: 'npm test' }, { guardWrite: { steer: [] } }, { gc: null }]) {
      const r = run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 't', ...parent } }));
      assert.equal(r.status, 2, JSON.stringify(parent));
      assert.match(r.stderr, /must be an object/, JSON.stringify(parent));
    }
  });

  test('harness-config: a value of the wrong type fails closed with 2 (a typo must not switch the gate off)', () => {
    for (const [extra, msg] of [
      [{ mergeGate: { enabled: 'yes' } }, 'mergeGate.enabled must be a boolean (got "yes")'],
      [{ mergeGate: { enabled: 1 } }, 'mergeGate.enabled must be a boolean'],
      [{ mergeGate: { stages: null } }, 'mergeGate.stages must be an array'],
      [{ benchmark: { required: 'false' } }, 'benchmark.required must be a boolean'],
      [{ staleWatch: '.claude' }, 'staleWatch must be an array'],
      [{ riskPaths: null }, 'riskPaths must be a string'],
      [{ commands: { test: ['npm', 'test'] } }, 'commands.test must be a string'],
      [{ backlog: { tracker: true } }, 'backlog.tracker must be a number or a string'],
      [{ mergeGate: { stages: [null, 1] } }, 'mergeGate.stages must be an array of strings (got [null,1])'],
      [{ visual: { widths: ['375'] } }, 'visual.widths must be an array of numbers'],
      [{ scenarioTests: ['e2e'] }, 'scenarioTests must be an array of objects'],
    ]) {
      const r = run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 't', ...extra } }));
      assert.equal(r.status, 2, JSON.stringify(extra));
      assert.ok(r.stderr.includes(msg), `${JSON.stringify(extra)}: ${r.stderr}`);
    }
    assert.equal(run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 1 } })).status, 2, 'required key not a string');
  });

  test('is-risk-path: a last list line without a trailing newline still counts (#14)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', 'src/a/*\nsrc/pay/*');
    const r = run('harness-is-risk-path', ['src/pay/x.ts'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'src/pay/x.ts\n');
  });

  test('is-risk-path: HARNESS_RISK_LIST_FILE with no args is the one risk-list parser doctor also uses (#13)', () => {
    const dir = project();
    put(dir, 'list', '# c\n src/a/* # x\n\n!src/a/ok.ts\nsrc/pay/*');
    const list = (file) => run('harness-is-risk-path', [], dir, { HARNESS_RISK_LIST_FILE: join(dir, file) });
    const r = list('list');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'src/a/*\n!src/a/ok.ts\nsrc/pay/*\n');
    put(dir, 'empty', '# none\n');
    assert.equal(list('empty').stdout, '');
    assert.equal(list('gone').status, 2, 'missing list');
  });

  test('is-risk-path: a changed file named --list is matched as a path, not a mode (#13)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', '*\n');
    put(dir, 'notes', 'secret-entry\n');
    let r = run('harness-is-risk-path', ['--list'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '--list\n');
    r = run('harness-is-risk-path', ['--list', 'notes'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '--list\nnotes\n', 'both matched as paths, list contents not printed');
    r = run('harness-is-risk-path', ['--list'], dir, { HARNESS_RISK_LIST_FILE: join(dir, 'notes') });
    assert.equal(r.stdout, '--list\n', 'any argument means match mode, whatever the env var');
  });

  test('is-risk-path: a changed file named --self-check among others is matched as a path, not a mode (#61)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', '--self-check\nsrc/pay/*\n');
    let r = run('harness-is-risk-path', ['--self-check', 'README.md'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '--self-check\n', 'matched as a path, self-check not run');
    put(dir, '.claude/risk-paths', 'src/pay/*\n');
    r = run('harness-is-risk-path', ['--self-check', 'README.md'], dir);
    assert.equal(r.status, 1, 'no match is 1, whatever the self-check would say');
    assert.equal(r.stdout, '');
    r = run('harness-is-risk-path', ['--self-check'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'harness-is-risk-path self-check ok\n', 'alone it is still the self-check');
  });

  test('is-risk-path: a failing self-check exits 2 (risk), never 1 (no risk)', () => {
    // A lone changed file named --self-check runs the self-check; callers read 1 as "no risk", 2 as risk.
    const dir = project();
    const stub = mkdtempSync(join(tmpdir(), 'harness-stub-'));
    const PATH = `${stub}:${process.env.PATH}`;
    const mktemp = (body) => {
      writeFileSync(join(stub, 'mktemp'), `#!/bin/sh\n${body}\n`);
      chmodSync(join(stub, 'mktemp'), 0o755);
    };
    mktemp('exit 1'); // mktemp itself fails
    let r = run('harness-is-risk-path', ['--self-check'], dir, { PATH });
    assert.equal(r.status, 2, r.stderr);
    mktemp(`echo ${stub}`); // a directory: the list cannot be written or read, so an assertion fails
    r = run('harness-is-risk-path', ['--self-check'], dir, { PATH });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^self-check: /m);
    assert.equal(r.stdout, '');
  });

  test('is-risk-path: a missing list path from config prints escaped, still exit 2 (#13)', () => {
    const dir = project({ config: { prefix: 'p', trunk: 't', riskPaths: 'gone\u001b[2J\u202e\u2028.txt' } });
    const r = run('harness-is-risk-path', ['x'], dir);
    assert.equal(r.status, 2, r.stderr);
    assert.doesNotMatch(r.stderr, /[\u001b\u202e\u2028]/);
    assert.match(r.stderr, /^harness-is-risk-path: .*missing$/m);
  });

  test('harness-config: a minVersion that is not X.Y.Z digits fails closed with 2 (#15)', () => {
    for (const v of ['v99.0.0', 'latest', '1.2', '1.2.3-beta']) {
      const r = run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 't', minVersion: v } }));
      assert.equal(r.status, 2, v);
      assert.ok(r.stderr.includes(`minVersion must be X.Y.Z digits or "" (got "${v}")`), r.stderr);
    }
    for (const v of ['0.5.8', '10.0.12', ''])
      assert.equal(run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 't', minVersion: v } })).status, 0, v);
  });

  test('harness-config: every documented key, the example and this repo config all pass', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const every = {
      prefix: 'p', name: 'n', trunk: 't', prod: 'main', repo: 'o/r', riskPaths: '.claude/risk-paths', markerPrefix: 'm',
      contextSource: '.context.md', contextDir: '.claude/context',
      commands: { test: 'a', lint: 'b', typecheck: 'c', install: 'd' },
      backlog: { blockerLabel: 'b', tracker: 1 },
      mergeGate: { enabled: true, stages: ['qa'], naLine: 'n/a' },
      guardWrite: { block: [], steer: { risk: 'r.md', strict: 's.md' } },
      retro: { paths: ['src/'] }, staleWatch: ['.claude'], scenarioTests: [{ root: 'e2e', pattern: 'x' }],
      benchmark: { required: true, since: '2026-12-18' }, advisor: { since: '' },
      visual: { widths: [375], command: 'x' }, docsPaths: ['docs/**'], gc: { regenerable: ['.next'] },
      banner: { status: { heading: 'Done' } }, auditAllowlist: '.audit-allowlist.json', minVersion: '0.1.0',
    };
    for (const config of [every, JSON.parse(readFileSync(join(root, 'examples/.claude/harness.json'), 'utf8')),
      JSON.parse(readFileSync(join(root, '.claude/harness.json'), 'utf8'))]) {
      const r = run('harness-config', ['get', 'trunk'], project({ config }));
      assert.equal(r.status, 0, `${config.prefix}: ${r.stderr}`);
    }
  });

  test('harness-config: bare and --help print the usage with every subcommand', () => {
    for (const args of [[], ['--help']]) {
      const r = run('harness-config', args, project({ config: null }));
      assert.equal(r.status, 0, r.stderr);
      for (const cmd of ['doctor', 'get', 'sh', 'root', 'plugin-root', '--self-check']) assert.ok(r.stdout.includes(cmd), cmd);
    }
    assert.equal(run('harness-config', ['nope'], project()).status, 64);
  });

  describe('harness-config doctor', () => {
    const version = JSON.parse(readFileSync(join(BIN, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
    // A PATH with node, git and bash, plus a fake gh exiting `ghExit` (a string: its script body; null: no gh at all).
    const pathWith = (ghExit) => {
      const d = mkdtempSync(join(tmpdir(), 'harness-path-'));
      symlinkSync(process.execPath, join(d, 'node'));
      for (const t of ['git', 'bash']) symlinkSync(execFileSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).trim(), join(d, t));
      if (ghExit !== null)
        writeFileSync(join(d, 'gh'), `#!/bin/sh\n${typeof ghExit === 'string' ? ghExit : `exit ${ghExit}`}\n`, { mode: 0o755 });
      return d;
    };
    const doctor = (dir, ghExit = 0) => run('harness-config', ['doctor'], dir, { PATH: pathWith(ghExit) });

    test('no config: says how to start, exit 3', () => {
      const r = doctor(project({ config: null }));
      assert.equal(r.status, 3);
      assert.match(r.stdout, /^fail {2}config: no \.claude\/harness\.json .*"prefix".*"trunk"/);
    });

    test('invalid config: the reason, exit 2', () => {
      const r = doctor(project({ config: { prefix: 'p', trunk: 't', mergegate: { enabled: true } } }));
      assert.equal(r.status, 2);
      assert.match(r.stdout, /^fail {2}config: .*unknown key mergegate \(did you mean mergeGate\?\)/);
    });

    test('healthy setup: every line ok, exit 0', () => {
      const dir = project({ config: { prefix: 'p', trunk: 't', minVersion: '0.0.1', guardWrite: { steer: { risk: 'steer.md' } } } });
      put(dir, '.claude/risk-paths', '# c\nsrc/pay/*\n!src/pay/ok.ts\n');
      put(dir, 'steer.md', 'x');
      for (const f of readdirSync(BIN)) put(dir, `scripts/harness/${f}`, readFileSync(join(BIN, f), 'utf8'));
      put(dir, 'scripts/harness/package.json', readFileSync(join(BIN, '..', 'package.json'), 'utf8'));
      const r = doctor(dir);
      assert.equal(r.status, 0, r.stdout);
      assert.doesNotMatch(r.stdout, /^(warn|fail)/m);
      for (const line of [/^ok {4}config: \.claude\/harness\.json is valid$/m, /^ok {4}required keys: prefix p, trunk t$/m, /^ok {4}repo: none \(merge gate off\)$/m,
        /^ok {4}riskPaths: 2 globs/m, /^ok {4}guardWrite\.steer\.risk: steer\.md$/m, /^ok {4}gh: signed in/m,
        new RegExp(`^ok {4}plugin: ${version.replace(/\./g, '\\.')} \\(minVersion 0\\.0\\.1\\)$`, 'm'),
        /^ok {4}scripts\/harness\/: matches/m])
        assert.match(r.stdout, line);
    });

    test('problems: fail lines exit 1; warnings name the fix', () => {
      const dir = project({ config: { prefix: 'p', trunk: 't', mergeGate: { enabled: true }, minVersion: '99.0.0',
        guardWrite: { steer: { strict: 'gone.md' } } } });
      put(dir, 'scripts/harness/harness-config', 'old');
      const r = doctor(dir, 1);
      assert.equal(r.status, 1, r.stdout);
      for (const line of [/^warn {2}repo: empty while mergeGate\.enabled: every merge will be refused/m,
        /^fail {2}riskPaths: \.claude\/risk-paths missing/m, /^fail {2}guardWrite\.steer\.strict: gone\.md missing$/m,
        /^warn {2}gh: not signed in/m, /^fail {2}plugin: .*minVersion is 99\.0\.0/m,
        /^warn {2}scripts\/harness\/: differs .* in .*harness-config.*package\.json/m])
        assert.match(r.stdout, line);
      put(dir, '.claude/risk-paths', '# only comments\n');
      assert.match(doctor(dir).stdout, /^warn {2}riskPaths: .* no globs/m);
      put(dir, '.claude/risk-paths', 'src/*\n!\n');
      assert.match(doctor(dir).stdout, /^warn {2}riskPaths: .* bare "!"/m);
      const odd = project({ config: { prefix: 'p', trunk: 't', repo: 'just-a-name' } });
      assert.match(doctor(odd).stdout, /^warn {2}repo: "just-a-name" is not owner\/name/m);
    });

    test('control characters in config strings print escaped (#13)', () => {
      const dir = project({ config: { prefix: 'p\u001b[2J\r\u0000\u009b', trunk: 't\u0007' } });
      put(dir, '.claude/risk-paths', 'src/*');
      const r = doctor(dir);
      assert.doesNotMatch(r.stdout, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
      assert.match(r.stdout, /^ok {4}required keys: prefix p\\x1b\[2J\\x0d\\x00\\x9b, trunk t\\x07$/m);
      assert.match(r.stdout, /^ok {4}riskPaths: 1 globs/m, "a last line without a newline counts in doctor too");
    });

    test('control characters in a config error print escaped on get stderr (#13)', () => {
      const dir = project({ config: { prefix: 'p', trunk: 't', 'k\u001b[2J\u009b': 1 } });
      const r = run('harness-config', ['get', 'trunk'], dir);
      assert.equal(r.status, 2, r.stderr);
      assert.doesNotMatch(r.stderr, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
      assert.match(r.stderr, /\\x1b\[2J\\x9b/);
    });

    test('bidi and line-separator characters in config strings print as \\u{…} (#13, #48)', () => {
      const dir = project({ config: { prefix: 'p\u202ex\u2028y', trunk: 't', 'k\u2066\u2029': 1 } });
      put(dir, '.claude/risk-paths', 'src/*');
      const bidi = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/;
      let r = doctor(dir);
      assert.doesNotMatch(r.stdout, bidi);
      assert.match(r.stdout, /k\\u\{2066\}\\u\{2029\}/, 'unknown key name escaped in the load error doctor prints');
      writeFileSync(join(dir, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p\u202ex\u2028y', trunk: 't' }));
      r = doctor(dir);
      assert.doesNotMatch(r.stdout, bidi);
      assert.match(r.stdout, /prefix p\\u\{202e\}x\\u\{2028\}y/);
    });

    test('gh that hangs: a timeout warning, not a hang (#13)', () => {
      const dir = project();
      put(dir, '.claude/risk-paths', 'src/*\n');
      const r = doctor(dir, 'exec /bin/sleep 10');
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /^warn {2}gh: auth check timed out after 5s/m);
    });

    test('no gh: a warning, not a failure', () => {
      const dir = project();
      put(dir, '.claude/risk-paths', 'src/*\n');
      const r = doctor(dir, null);
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /^warn {2}gh: not installed/m);
    });
  });

  test('audit-gate: allowlist file from config, blocks the rest', () => {
    const dir = project({ config: { prefix: 'p', trunk: 't', auditAllowlist: 'sec/allow.json' } });
    const via = (id) => ({ url: `https://x/${id}`, severity: 'high', name: 'pkg', title: 't' });
    put(dir, 'audit.json', JSON.stringify({ vulnerabilities: { pkg: { via: [via('G-1')] } } }));
    const blocked = run('harness-audit-gate', ['audit.json'], dir);
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /BLOCKED {2}G-1/);
    put(dir, 'sec/allow.json', JSON.stringify({ 'G-1': { issue: '#7', reason: 'r' } }));
    const allowed = run('harness-audit-gate', ['audit.json'], dir);
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.match(allowed.stdout, /allowed {2}G-1 .* -> #7/);
    put(dir, 'err.json', JSON.stringify({ error: { code: 'ENOTFOUND' } }));
    assert.equal(run('harness-audit-gate', ['err.json'], dir).status, 1, 'npm error fails closed');
  });

  test('worktree-gc: dry run in a plain checkout', () => {
    const dir = project();
    const r = run('harness-worktree-gc', [], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /free disk: [\d.]+ GB/);
    assert.equal(run('harness-worktree-gc', ['--check-free=0'], dir).status, 0);
  });

  test('marker: posts the configured prefix through gh', () => {
    const dir = project();
    const fake = mkdtempSync(join(tmpdir(), 'harness-gh-'));
    const got = join(fake, 'body');
    writeFileSync(join(fake, 'gh'), `#!/bin/sh\necho "$*" > "${got}.args"\ncat > "${got}"\n`, {
      mode: 0o755,
    });
    put(dir, 'body.md', 'all good\n');
    const r = run('harness-marker', ['12', 'qa', '--body-file', 'body.md'], dir, {
      PATH: `${fake}:${process.env.PATH}`,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(got, 'utf8'), '<!-- acme:qa -->\nall good\n');
    assert.equal(readFileSync(`${got}.args`, 'utf8').trim(), 'pr comment 12 --body-file -');
    const na = run('harness-marker', ['12', 'security', '--na'], dir, {
      PATH: `${fake}:${process.env.PATH}`,
    });
    assert.equal(na.status, 0, na.stderr);
    assert.equal(readFileSync(got, 'utf8'), '<!-- acme:security -->\nn/a: no money/auth/rules path\n');
  });

  test('cost-report: groups ~/.claude/metrics/costs.jsonl by branch', () => {
    const home = mkdtempSync(join(tmpdir(), 'harness-home-'));
    put(
      home,
      '.claude/metrics/costs.jsonl',
      [
        { branch: 'a', approx_usd: 1, tokens: { output: 5 } },
        { branch: 'a', approx_usd: 2 },
        'not json',
      ]
        .map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
        .join('\n')
    );
    const r = run('harness-cost-report', ['--json'], tmpdir(), { HOME: home });
    assert.equal(r.status, 0, r.stderr);
    const { totals } = JSON.parse(r.stdout);
    assert.equal(totals.sessions, 2);
    assert.equal(totals.usd, 3);
  });
});

describe('config and matcher follow-ups (#29-#33)', () => {
  // A PATH with node, git and a gh that is signed in; bash only when asked.
  const toolPath = (withBash = true) => {
    const d = mkdtempSync(join(tmpdir(), 'harness-path-'));
    symlinkSync(process.execPath, join(d, 'node'));
    for (const t of withBash ? ['git', 'bash'] : ['git'])
      symlinkSync(execFileSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).trim(), join(d, t));
    writeFileSync(join(d, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    return d;
  };
  // A copy of bin/ (with package.json, as the README's cp line makes it) at <dir>/<rel>.
  const copyBin = (dir, rel) => {
    cpSync(BIN, join(dir, rel), { recursive: true });
    cpSync(join(BIN, '..', 'package.json'), join(dir, rel, 'package.json'));
    return join(dir, rel);
  };
  const doctorAt = (bin, dir, withBash = true) =>
    spawnSync(join(bin, 'harness-config'), ['doctor'], { cwd: dir, encoding: 'utf8', env: { ...baseEnv, PATH: toolPath(withBash) } });

  test('is-risk-path works in bash POSIX mode (#32)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', 'src/pay/*\n!src/pay/ok.ts\n');
    const posix = { POSIXLY_CORRECT: '1' };
    let r = run('harness-is-risk-path', ['src/pay/x.ts', 'src/pay/ok.ts', 'README.md'], dir, posix);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'src/pay/x.ts\n');
    assert.equal(run('harness-is-risk-path', ['README.md'], dir, posix).status, 1, 'no match is still 1');
    r = run('harness-is-risk-path', [], dir, { ...posix, HARNESS_RISK_LIST_FILE: join(dir, '.claude/risk-paths') });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'src/pay/*\n!src/pay/ok.ts\n');
    r = run('harness-is-risk-path', ['--self-check'], dir, posix);
    assert.equal(r.status, 0, r.stderr);
    put(dir, '.claude/risk-paths', '# only comments\n');
    assert.equal(run('harness-is-risk-path', ['x'], dir, posix).status, 1, 'an empty list matches nothing');
  });

  test('is-risk-path prints matched paths literally in every bash mode (#42)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', 'q*\n-n\n');
    const paths = ['q\\r', '-n', 'q\\c-tail', 'README.md'];
    const plain = run('harness-is-risk-path', paths, dir);
    const posix = run('harness-is-risk-path', paths, dir, { POSIXLY_CORRECT: '1' });
    for (const r of [plain, posix]) {
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, 'q\\r\n-n\nq\\c-tail\n');
    }
    assert.equal(posix.stdout, plain.stdout, 'same stdout in both modes');
  });

  test('doctor names why the risk list could not be parsed (#33)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', 'src/*\n');
    let r = doctorAt(BIN, dir, false);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /^fail {2}riskPaths: could not parse \.claude\/risk-paths: bash is not on PATH/m);
    // A vendored copy with an older matcher (no list mode: zero args is "no match", exit 1).
    const bin = copyBin(mkdtempSync(join(tmpdir(), 'harness-old-')), 'bin');
    writeFileSync(join(bin, 'harness-is-risk-path'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    r = doctorAt(bin, dir);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /^fail {2}riskPaths: could not parse .*harness-is-risk-path beside this harness-config has no list mode.*re-copy the plugin's bin\/\*/m);
    assert.doesNotMatch(r.stdout, /needs bash/);
    writeFileSync(join(bin, 'harness-is-risk-path'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
    assert.match(doctorAt(bin, dir).stdout, /^fail {2}riskPaths: could not parse \.claude\/risk-paths: harness-is-risk-path could not read it/m);
  });

  test('invisible characters and backslashes print escaped (#31)', () => {
    const dir = project({ config: { prefix: 'p\u061c\u200b\u200c\u200d\ufeffq', trunk: 'a\\x1b\u001b' } });
    put(dir, '.claude/risk-paths', 'src/*\n');
    let r = run('harness-config', ['doctor'], dir);
    assert.doesNotMatch(r.stdout, /[\u061c\u200b-\u200d\ufeff]/);
    assert.match(r.stdout, /prefix p\\u\{61c\}\\u\{200b\}\\u\{200c\}\\u\{200d\}\\u\{feff\}q, /);
    assert.match(r.stdout, /trunk a\\\\x1b\\x1b$/m, 'a literal backslash prints doubled, unlike an escape');
    writeFileSync(join(dir, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 't', 'k\ufeff\\': 1 }));
    r = run('harness-config', ['get', 'trunk'], dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /unknown key k\\u\{feff\}\\\\ /);
    const gone = project({ config: { prefix: 'p', trunk: 't', riskPaths: 'gone\u200b\u061c\\x.txt' } });
    r = run('harness-is-risk-path', ['x'], gone);
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /[\u061c\u200b]/);
    assert.ok(r.stderr.includes("gone\\342\\200\\213\\330\\234\\\\x.txt"), `the matcher's %q form: octal bytes, backslash doubled: ${r.stderr}`);
  });

  test('scenarioTests elements need string root and a non-empty pattern that compiles (#30, #40)', () => {
    for (const [st, msg] of [
      [[{}], 'scenarioTests[0] must have string "root" and "pattern" (got {})'],
      [[{ root: 'e2e', pattern: 'x' }, { root: 'e2e' }], 'scenarioTests[1] must have string "root" and "pattern"'],
      [[{ root: 'e2e', pattern: 1 }], 'scenarioTests[0] must have string "root" and "pattern"'],
      [[{ root: 1, pattern: 'x' }], 'scenarioTests[0] must have string "root" and "pattern"'],
      [[{ root: 'e2e', pattern: '(' }], 'scenarioTests[0].pattern is not a valid regex'],
      [[{ root: 'e2e', pattern: '' }], 'scenarioTests[0].pattern must not be empty'],
    ]) {
      const r = run('harness-config', ['get', 'trunk'], project({ config: { prefix: 'p', trunk: 't', scenarioTests: st } }));
      assert.equal(r.status, 2, JSON.stringify(st));
      assert.ok(r.stderr.includes(msg), `${JSON.stringify(st)}: ${r.stderr}`);
    }
    const sc = run('harness-scenario-check', [], project({ config: { prefix: 'p', trunk: 't', scenarioTests: [{}] } }));
    assert.equal(sc.status, 2, sc.stderr);
    assert.ok(sc.stderr.includes('scenarioTests[0] must have'), sc.stderr);
    const empty = run('harness-scenario-check', [], project({ config: { prefix: 'p', trunk: 't', scenarioTests: [{ root: 'e2e', pattern: '' }] } }));
    assert.equal(empty.status, 2, empty.stderr);
    assert.ok(empty.stderr.includes('scenarioTests[0].pattern must not be empty'), empty.stderr);
    const ok = project({ config: { prefix: 'p', trunk: 't', scenarioTests: [{ root: 'e2e', pattern: '\\.spec\\.ts$' }] } });
    assert.equal(run('harness-config', ['get', 'trunk'], ok).status, 0);
  });

  test('a miscased required key gets a did-you-mean; exit stays 2 (#29)', () => {
    const r = run('harness-config', ['get', 'prefix'], project({ config: { prefix: 'p', Trunk: 't' } }));
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /missing trunk \(found "Trunk": did you mean trunk\?\)/);
    const none = run('harness-config', ['get', 'prefix'], project({ config: { prefix: 'p' } }));
    assert.doesNotMatch(none.stderr, /did you mean/);
  });

  test('doctor: symlinked scripts/harness, a vendored copy, no manifest version (#29)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', 'src/*\n');
    mkdirSync(join(dir, 'scripts'));
    symlinkSync(BIN, join(dir, 'scripts', 'harness'));
    let r = doctorAt(BIN, dir);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /^ok {4}scripts\/harness\/: a symlink to this plugin's bin\/$/m);
    assert.doesNotMatch(r.stdout, /run the plugin's harness-config doctor/);
    const vend = project();
    put(vend, '.claude/risk-paths', 'src/*\n');
    const bin = copyBin(vend, 'scripts/harness');
    r = doctorAt(bin, vend);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /^warn {2}scripts\/harness\/: this is the vendored copy; run the plugin's harness-config doctor to compare$/m);
    assert.match(r.stdout, /^warn {2}plugin: no manifest version at .*; cannot check minVersion$/m);
  });
});

describe('one escape class and format (#48) and NUL output (#53)', () => {
  const ROOT = join(BIN, '..', '..', '..');
  test('harness-config escapes every category the banner strips, as \\xNN / \\u{…} (#48)', () => {
    // soft hyphen (Cf), U+2065 (Cn), U+206A (Cf), a variation selector (Mn, default-ignorable), U+FFF9 (Cf),
    // a tag character (astral Cf), private use (Co), plus a lone surrogate (Cs)
    const odd = '\u00ad\u2065\u206a\ufe00\ufff9\u{e0041}\ue000\ud800';
    const dir = project({ config: { prefix: `p${odd}q`, trunk: 't' } });
    put(dir, '.claude/risk-paths', 'src/*\n');
    let r = run('harness-config', ['doctor'], dir);
    assert.ok(r.stdout.includes('prefix p\\xad\\u{2065}\\u{206a}\\u{fe00}\\u{fff9}\\u{e0041}\\u{e000}\\u{d800}q, '), r.stdout);
    writeFileSync(join(dir, '.claude', 'harness.json'), JSON.stringify({ prefix: 'p', trunk: 't', [`k${odd}`]: 1 }));
    r = run('harness-config', ['get', 'trunk'], dir);
    assert.equal(r.status, 2);
    assert.ok(r.stderr.includes('unknown key k\\xad\\u{2065}\\u{206a}\\u{fe00}\\u{fff9}\\u{e0041}\\u{e000}\\u{d800}'), r.stderr);
    for (const out of [r.stdout, r.stderr]) assert.doesNotMatch(out, /(?!\n)[\p{C}\p{Default_Ignorable_Code_Point}]/u, 'no raw character but the line ends');
  });

  test("the canonical class is the banner's HARNESS_STRIP, and it lives in one bin file (#48)", async () => {
    const banner = readFileSync(join(ROOT, 'plugins', 'harness', 'hooks', 'session-banner.sh'), 'utf8');
    const strip = banner.match(/^export HARNESS_STRIP='([^']*)'$/m)[1];
    const { STRIP_CLASS } = await import(join(BIN, 'harness-config'));
    assert.equal(STRIP_CLASS, strip, 'harness-config and the session banner disagree on the strip class');
    const copies = readdirSync(BIN).filter((f) => readFileSync(join(BIN, f), 'utf8').includes('Default_Ignorable_Code_Point'));
    assert.deepEqual(copies, ['harness-config'], 'no bin tool keeps its own copy of the class');
  });

  test('is-risk-path HARNESS_RISK_NUL=1 prints matches NUL-terminated; no argument can select it (#53)', () => {
    const dir = project();
    put(dir, '.claude/risk-paths', 'src/pay/*\n');
    const nul = { HARNESS_RISK_NUL: '1' };
    let r = run('harness-is-risk-path', ['src/pay/a\nb.ts', 'x.md', 'src/pay/c.ts'], dir, nul);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'src/pay/a\nb.ts\0src/pay/c.ts\0');
    r = run('harness-is-risk-path', ['x.md'], dir, nul);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    r = run('harness-is-risk-path', ['src/pay/a\nb.ts', 'src/pay/c.ts'], dir);
    assert.equal(r.stdout, 'src/pay/a\nb.ts\nsrc/pay/c.ts\n', 'default output unchanged');
    // Every argument is a path: one file named "-z<LF>--" reaches merge-gate's newline-split call as `-z`, `--`
    // (advisor, #57), so no argument may switch the output or drop a name from matching.
    put(dir, '.claude/risk-paths', '*\n');
    r = run('harness-is-risk-path', ['-z', '--'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '-z\n--\n');
    r = run('harness-is-risk-path', ['-z', '--', '--self-check'], dir);
    assert.equal(r.stdout, '-z\n--\n--self-check\n');
    r = run('harness-is-risk-path', [], dir, nul);
    assert.equal(r.status, 1, 'NUL mode with no paths: no match, not list mode');
  });
});
