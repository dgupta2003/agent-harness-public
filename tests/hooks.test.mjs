// Hook tests: drive the real plugin hook scripts and bin/harness-is-risk-path as child processes
// against a fixture project built in a temp dir per run (fake `gh` on PATH). Ported from the
// money-paths, merge-gate and workflow-router blocks of the project harness test this plugin came
// from; the fixture uses marker prefix `acme` to prove it is read from config, not hard-coded.
// Run: node --test tests/hooks.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'harness');
const HOOK = (n) => join(PLUGIN, 'hooks', n);
const RISK = join(PLUGIN, 'bin', 'harness-is-risk-path');
const FIXTURE_LIST = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'risk-paths');

let tmp = '';
let ROOT = ''; // the main fixture project
const exec = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const root = opts.root ?? ROOT;
    const c = spawn(cmd, args, {
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...opts.env },
    });
    let stdout = '';
    let stderr = '';
    c.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    c.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    c.on('error', reject);
    c.on('close', (status) => resolve({ status, stdout, stderr }));
    c.stdin.on('error', () => {}); // EPIPE when the script exits without reading stdin
    c.stdin.end(opts.input ?? '');
  });
const bash = (args, opts) => exec('bash', args, opts);

const fake = (name, body) => {
  const p = join(tmp, name);
  writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(p, 0o755);
};
// A fixture project: .claude/harness.json (raw string or object), optional risk list and steer files.
const project = (name, config, { list = true } = {}) => {
  const root = join(tmp, name);
  mkdirSync(join(root, '.claude'), { recursive: true });
  if (config !== undefined)
    writeFileSync(
      join(root, '.claude', 'harness.json'),
      typeof config === 'string' ? config : JSON.stringify(config)
    );
  if (list) copyFileSync(FIXTURE_LIST, join(root, '.claude', 'money-paths'));
  return root;
};
const BASE = {
  prefix: 'acme',
  trunk: 'staging',
  mergeGate: { enabled: true },
  riskPaths: '.claude/money-paths',
};
let OFF = '';
let BAD = '';
let NOLIST = '';
let DISABLED = '';

before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'harness-hooks-'));
  ROOT = project('proj', {
    ...BASE,
    guardWrite: {
      block: ['*serviceAccount*.json', 'secrets/*'],
      steer: { risk: '.claude/steer-risk.md', strict: '.claude/steer-strict.md' },
    },
  });
  writeFileSync(
    join(ROOT, '.claude', 'steer-risk.md'),
    'MONEY-PATH INVARIANTS (fixture):\n1. INR amounts are PAISE.\n'
  );
  writeFileSync(join(ROOT, '.claude', 'steer-strict.md'), 'STRICT PATH (fixture): fail closed.\n');
  spawnSync('git', ['init', '-q'], { cwd: ROOT });
  spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/o/fixture.git'], { cwd: ROOT });
  OFF = project('off', undefined);
  BAD = project('bad', '{ not json');
  NOLIST = project('nolist', BASE, { list: false });
  DISABLED = project('disabled', { ...BASE, mergeGate: { enabled: false } });

  // `gh pr view` prints the PR JSON; `gh api --paginate …/files` prints one path per line.
  fake(
    'gh',
    [
      'case "$1 $2" in',
      '  "repo view") [ -n "${FAKE_GH_REPO:-}" ] && { echo "$FAKE_GH_REPO"; exit 0; }; git remote get-url origin 2>/dev/null | sed -E \'s#^https://github.com/##; s#[.]git$##\' ;;',
      '  "pr view") [ -n "${FAKE_PR_FAIL:-}" ] && exit 1; [ -n "${FAKE_PR_DIR:-}" ] && [ "$(pwd -P)" != "$(cd "$FAKE_PR_DIR" && pwd -P)" ] && exit 1; printf \'%s\' "$FAKE_PR_JSON" ;;',
      '  "api "*) [ -n "$FAKE_FILES" ] && printf \'%s\\n\' "$FAKE_FILES"; exit 0 ;;',
      'esac',
    ].join('\n')
  );
  // A PATH with the tools merge-gate needs but no python3 (ops: a machine without python3).
  // node is there because the config is read through bin/harness-config.
  mkdirSync(join(tmp, 'nopy'));
  for (const t of ['bash', 'cat', 'sed', 'grep', 'dirname', 'tr', 'env', 'node']) {
    const where = spawnSync('bash', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim();
    symlinkSync(where, join(tmp, 'nopy', t));
  }
  symlinkSync(join(tmp, 'gh'), join(tmp, 'nopy', 'gh'));
});
after(() => rmSync(tmp, { recursive: true, force: true }));

const isRisk = (p, root) => bash([RISK, p], { root });
const steer = (rel, root = ROOT) =>
  bash([HOOK('guard-write.sh')], {
    root,
    input: JSON.stringify({ tool_input: { file_path: join(root, rel) } }),
  });

describe('risk-path list', () => {
  it('[harness-model-split-S16] harness-is-risk-path flags every strict path', async () => {
    for (const p of [
      'src/middleware.ts',
      'storage.rules',
      'next.config.mjs',
      'src/lib/csp.ts',
      'src/lib/rate-limit.ts',
      'src/lib/guardians/x.ts',
      'src/lib/share/x.ts',
      'src/app/api/unsubscribe/route.ts',
      'src/lib/db/collections.ts',
      '.claude/hooks/merge-gate.sh',
      '.claude/settings.json',
      '.claude/money-paths',
    ]) {
      const r = await isRisk(p);
      assert.deepEqual({ p, status: r.status, out: r.stdout.trim() }, { p, status: 0, out: p });
    }
    // The harness tooling exclusion is kept.
    assert.equal((await isRisk('scripts/acme-harness-audit.mjs')).status, 1);
    // ...except the worktree gc, which deletes branches and remote refs (#1090, F4).
    const gc = await isRisk('scripts/acme-worktree-gc.mjs');
    assert.deepEqual(
      { status: gc.status, out: gc.stdout.trim() },
      { status: 0, out: 'scripts/acme-worktree-gc.mjs' }
    );
    // `!scripts/acme-[!w]*` leaves every acme-w* script risk, so a new one fails closed.
    assert.equal((await isRisk('scripts/acme-wave.mjs')).status, 0);
  });

  it('exits 2 (fail closed) when the list is missing or the harness is off/invalid', async () => {
    for (const root of [NOLIST, OFF, BAD])
      assert.equal((await isRisk('src/lib/payments/x.ts', root)).status, 2, root);
    assert.equal((await isRisk(join(ROOT, 'README.md'))).status, 1);
  });

  it('--self-check passes', async () => {
    const r = await bash([RISK, '--self-check']);
    assert.equal(r.status, 0, r.stderr);
  });

  it('[harness-model-split-S16] guard-write steers strict paths with the strict file, risk paths with the risk file', async () => {
    for (const rel of ['src/lib/payments/calculator.ts', 'src/app/api/webhooks/pay/route.ts']) {
      const r = await steer(rel);
      assert.deepEqual({ rel, status: r.status }, { rel, status: 0 });
      assert.match(r.stdout, /MONEY-PATH INVARIANTS/);
      const out = JSON.parse(r.stdout).hookSpecificOutput;
      assert.equal(out.hookEventName, 'PreToolUse');
      assert.equal(out.additionalContext, 'MONEY-PATH INVARIANTS (fixture):\n1. INR amounts are PAISE.');
    }
    for (const rel of ['src/lib/csp.ts', 'src/lib/db/collections.ts', '.claude/hooks/merge-gate.sh']) {
      const r = await steer(rel);
      assert.deepEqual({ rel, status: r.status }, { rel, status: 0 });
      assert.match(r.stdout, /STRICT PATH/);
      assert.doesNotMatch(r.stdout, /PAISE/);
    }
    assert.equal((await steer('src/components/ui/AppIcon.tsx')).stdout, '');
  });
});

describe('guard-write', () => {
  it('always blocks .env* and .claude/settings.json, plus guardWrite.block globs', async () => {
    for (const rel of ['.env', '.env.local', 'app/.env.production', '.claude/settings.json']) {
      const r = await steer(rel);
      assert.deepEqual({ rel, status: r.status }, { rel, status: 2 });
      assert.match(r.stderr, /BLOCKED/);
    }
    for (const rel of ['keys/my-serviceAccount-prod.json', 'secrets/a.txt']) {
      const r = await steer(rel);
      assert.deepEqual({ rel, status: r.status }, { rel, status: 2 });
      assert.match(r.stderr, /guardWrite\.block/);
    }
    assert.equal((await steer('docs/notes.md')).status, 0);
  });

  it('no steer file configured or present => no injection', async () => {
    const r = await steer('src/lib/payments/x.ts', DISABLED); // no guardWrite.steer in its config
    assert.deepEqual({ status: r.status, out: r.stdout }, { status: 0, out: '' });
  });

  it('harness off => exit 0 silently, even for .env', async () => {
    for (const rel of ['.env', 'src/lib/payments/x.ts']) {
      const r = await steer(rel, OFF);
      assert.deepEqual({ rel, s: r.status, o: r.stdout, e: r.stderr }, { rel, s: 0, o: '', e: '' });
    }
  });

  it('.claude/harness.json is hand-edit only (review #3), also when it is invalid (review #2)', async () => {
    for (const root of [ROOT, BAD]) {
      const r = await steer('.claude/harness.json', root);
      assert.equal(r.status, 2);
      assert.match(r.stderr, /by hand/);
    }
  });

  it('invalid harness.json => message tells the user to fix it by hand', async () => {
    const r = await steer('docs/notes.md', BAD);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /fix \.claude\/harness\.json by hand/);
  });

  it('a configured steer file that is missing warns on stderr (review #11)', async () => {
    const root = project('missing-steer', { ...BASE, guardWrite: { steer: { risk: '.claude/nope.md' } } });
    const r = await steer('src/lib/payments/x.ts', root);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /nope\.md/);
  });

  it('invalid harness.json => blocks (exit 2) with the config error', async () => {
    const r = await steer('docs/notes.md', BAD);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /harness\.json/);
  });
});

describe('security review fixes', () => {
  it('guard-write: ../ segments cannot dodge a block glob or the hard blocks', async () => {
    // Raw strings: path.join would normalise the ../ away before the hook sees it.
    for (const rel of ['docs/../secrets/a.txt', 'docs/../.claude/harness.json', 'x/../.claude/settings.json']) {
      const r = await bash([HOOK('guard-write.sh')], {
        root: ROOT,
        input: JSON.stringify({ tool_input: { file_path: `${ROOT}/${rel}` } }),
      });
      assert.deepEqual({ rel, status: r.status }, { rel, status: 2 });
    }
  });
  it('guard-write: a symlink named like a blocked file is still blocked (literal path checked too)', async () => {
    const target = join(ROOT, 'docs-target.txt');
    writeFileSync(target, 'x');
    for (const link of ['.env.link-test', 'secrets/link.txt']) {
      mkdirSync(dirname(join(ROOT, link)), { recursive: true });
      try { symlinkSync(target, join(ROOT, link)); } catch {}
      const r = await bash([HOOK('guard-write.sh')], {
        root: ROOT,
        input: JSON.stringify({ tool_input: { file_path: join(ROOT, link) } }),
      });
      assert.deepEqual({ link, status: r.status }, { link, status: 2 });
    }
  });
  it('guard-write: a path with a newline or other control character is refused', async () => {
    for (const fp of [`${ROOT}/docs/a\n${ROOT}/docs/b.md`, `${ROOT}/.env\nx`, `${ROOT}/docs/a\tb.md`]) {
      const r = await bash([HOOK('guard-write.sh')], {
        root: ROOT,
        input: JSON.stringify({ tool_input: { file_path: fp } }),
      });
      assert.deepEqual({ fp, status: r.status }, { fp, status: 2 });
      assert.match(r.stderr, /control character/);
    }
  });
  it('merge-gate: quoted or env-config retargeting is refused too', async () => {
    for (const cmd of ['"GH_REPO=o/other" gh pr merge 5', "env 'GH_HOST=x' gh pr merge 5", 'GH_CONFIG_DIR=/tmp/c gh pr merge 5']) {
      const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
    assert.equal((await gate(MERGE, { comments: [...FOUR, ADVISOR] })).status, 0);
  });
  it('merge-gate: GH_REPO / GH_HOST retargeting is refused like -R', async () => {
    for (const cmd of ['GH_REPO=o/other gh pr merge 5', 'GH_HOST=x.example gh pr merge 5', 'env GH_REPO=o/other gh pr merge 5']) {
      const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
  });
});

describe('gate hardening before public release (security review 2026-12-19)', () => {
  const M = 'gh pr ' + 'merge';
  it('merge-gate: a command that changes directory or git dir before merging is refused', async () => {
    for (const cmd of [`cd ../other && ${M} 5`, `pushd /x; ${M} 5`, `cd /x; ${M} 5 --squash`,
      `GIT_DIR=/x/.git ${M} 5`, `git --git-dir=/x/.git status && ${M} 5`, `(cd /x && ${M} 5)`]) {
      const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
    assert.equal((await gate(`${M} 5`, { comments: [...FOUR, ADVISOR] })).status, 0);
  });
  it('merge-gate: the current-branch form (no PR number) is refused', async () => {
    for (const cmd of [M, `${M} --squash`, `git switch feature && ${M} --squash`]) {
      const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
      assert.match(r.stderr, /PR number/);
    }
  });
  it('merge-gate: markers count only from OWNER / MEMBER / COLLABORATOR comments', async () => {
    for (const assoc of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', undefined]) {
      const r = await gate(MERGE, { comments: [...FOUR, ADVISOR], assoc: assoc ?? '' });
      assert.deepEqual({ assoc, status: r.status }, { assoc, status: 2 });
    }
    for (const assoc of ['OWNER', 'MEMBER', 'COLLABORATOR'])
      assert.equal((await gate(MERGE, { comments: [...FOUR, ADVISOR], assoc })).status, 0, assoc);
  });
  it('guard-write: blocks every .claude/settings*.json, the risk list, steer files and .githooks/*', async () => {
    for (const rel of ['.claude/settings.local.json', 'pkg/.claude/settings.local.json', '.claude/money-paths',
      '.claude/steer-risk.md', '.claude/steer-strict.md', '.githooks/pre-push']) {
      const r = await steer(rel);
      assert.deepEqual({ rel, status: r.status }, { rel, status: 2 });
      assert.match(r.stderr, /by hand/);
    }
    assert.equal((await steer('docs/settings.json')).status, 0);
  });
});

describe('gate hardening, round 2 (security review 2026-12-19)', () => {
  const M = 'gh pr ' + 'merge';
  it('merge-gate: cd hidden behind a quote or backslash is refused', async () => {
    for (const cmd of [`bash -c "cd /x && ${M} 5"`, `sh -c 'cd /x; ${M} 5'`, `\\cd /x && ${M} 5`,
      `"cd" /x && ${M} 5`, `c\\d /x && ${M} 5`, `env -C /x gh pr merge 5`, `env --chdir=/x gh pr merge 5`]) {
      const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
  });
  it('merge-gate: reads the PR from the shell cwd in the payload (where gh will merge)', async () => {
    const other = mkdtempSync(join(tmp, 'elsewhere-'));
    const ok = { comments: [...FOUR, ADVISOR], prDir: ROOT };
    assert.equal((await gate(`${M} 5`, { ...ok, cwd: ROOT })).status, 0);
    assert.equal((await gate(`${M} 5`, { ...ok, cwd: other })).status, 2, 'gh ran outside the payload cwd');
  });
  it('merge-gate: the merge must be a bare `gh pr merge <N> [flags]` command', async () => {
    for (const cmd of [`FOO=1 ${M} 5`, `sudo -D /x ${M} 5`, `nice ${M} 5`, `git -c a=b status; ${M} 5`,
      `GIT_CONFIG_COUNT=1 ${M} 5`, `true && ${M} 5`, `${M} 5 && echo done`]) {
      const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
    for (const cmd of [`${M} 5 --squash --delete-branch`, `  ${M} 5  `])
      assert.equal((await gate(cmd, { comments: [...FOUR, ADVISOR] })).status, 0, cmd);
  });
  it('merge-gate: a shell cwd in another repo than the configured one is refused', async () => {
    const other = mkdtempSync(join(tmp, 'otherrepo-'));
    spawnSync('git', ['init', '-q'], { cwd: other });
    spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/o/other.git'], { cwd: other });
    const r = await gate(`${M} 5`, { comments: [...FOUR, ADVISOR], cwd: other });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /o\/other/);
  });
  it('merge-gate: the repo is the one gh resolves (not git origin); unset repo fails closed', async () => {
    const M5 = `${M} 5`, ok = { comments: [...FOUR, ADVISOR] };
    const r = await gate(M5, { ...ok, ghRepo: 'o/other' });
    assert.equal(r.status, 2, 'gh would merge in o/other (e.g. gh repo set-default)');
    assert.match(r.stderr, /o\/other/);
    const other = mkdtempSync(join(tmp, 'ghdefault-'));
    spawnSync('git', ['init', '-q'], { cwd: other });
    spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/o/fork.git'], { cwd: other });
    assert.equal((await gate(M5, { ...ok, cwd: other, ghRepo: 'o/fixture' })).status, 0, 'gh resolves the configured repo');
    const norepo = project('norepo', BASE); // no remote, no `repo` key
    const u = await gate(M5, { ...ok, root: norepo });
    assert.equal(u.status, 2);
    assert.match(u.stderr, /repo/);
  });
  it('merge-gate: review round fixes (quoted cd ok, # cannot hide a command, risk list from the project)', async () => {
    const ok = { comments: [...FOUR, ADVISOR] };
    for (const cmd of [`${M} 5 --squash --subject "fix(gate): refuse cd in merge (#30)" --body-file /tmp/b.md`,
      `${M} 5 --subject "GIT_DIR and --chdir are refused"`])
      assert.equal((await gate(cmd, ok)).status, 0, cmd);
    assert.equal((await gate(`${M} 5 --body a#b; touch /tmp/x`, ok)).status, 2, '# must not hide `; touch`');
    // Shell cwd is another clone of the same repo with no risk list: the list still comes from the project.
    const clone = mkdtempSync(join(tmp, 'clone-'));
    spawnSync('git', ['init', '-q'], { cwd: clone });
    spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/o/fixture.git'], { cwd: clone });
    const r = await gate(`${M} 5`, { ...ok, cwd: clone, noProjectDir: true });
    assert.equal(r.status, 0, r.stderr);
  });
  it('merge-gate: advisor round (-R spellings, command substitution)', async () => {
    const ok = { comments: [...FOUR, ADVISOR] };
    for (const cmd of [`${M} 5 -sR o/other`, `${M} 5 "--repo" o/other`, `${M} 5 '-R' o/other`, `${M} 5 --repo=o/other`,
      `${M} 5 --body "$(gh repo set-default o/other)"`, `${M} 5 --body "\`id\`"`]) {
      const r = await gate(cmd, ok);
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
    assert.equal((await gate(`${M} 5 --squash -d`, ok)).status, 0);
  });
  it('merge-gate: shell expansion in a merge is refused (brace, $VAR, ANSI-C quote, glob)', async () => {
    const ok = { comments: [...FOUR, ADVISOR] };
    for (const cmd of [`${M} 5 {-R,o/other}`, `${M} 5 $X`, `${M} 5 $'-R' o/other`, `${M} 5 --subject "$HOME"`,
      `${M} 5 -[R] o/other`, `${M} 5 --body-file ~/b.md`, `${M} 5 \\'{-R,o/other} \\'`, `${M} 5 --subject "a\\"{-R,o/x}"`]) {
      const r = await gate(cmd, ok);
      assert.deepEqual({ cmd, status: r.status }, { cmd, status: 2 });
    }
    for (const cmd of [`${M} 5 --subject 'a $b {c} *'`, `${M} 5 --squash --subject "fix(x): y (#5)" --body-file /tmp/b.md`])
      assert.equal((await gate(cmd, ok)).status, 0, cmd);
  });
  it('guard-write: the risk list and steer files are blocked in nested checkouts (lanes) too', async () => {
    for (const rel of ['.claude/worktrees/lane-a/.claude/money-paths', '.claude/worktrees/lane-a/.claude/steer-risk.md'])
      assert.deepEqual({ rel, status: (await steer(rel)).status }, { rel, status: 2 });
  });
  it('guard-write: case variants and .git/ internals are blocked too', async () => {
    for (const rel of ['.Claude/Settings.local.json', '.CLAUDE/harness.JSON', '.GitHooks/pre-push',
      '.claude/Money-Paths', '.ENV', '.git/config', '.git/hooks/pre-push', 'sub/.git/hooks/post-merge',
      '.git', 'sub/.git', '.gitmodules']) {
      const r = await steer(rel);
      assert.deepEqual({ rel, status: r.status }, { rel, status: 2 });
    }
    assert.equal((await steer('docs/git-notes.md')).status, 0);
  });
});

describe('merge-gate: a lone changed file named --self-check', () => {
  it('a failing self-check is risk: the n/a security marker does not let it merge', async () => {
    const stub = join(tmp, 'stub-mktemp');
    mkdirSync(stub, { recursive: true });
    writeFileSync(join(stub, 'mktemp'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(stub, 'mktemp'), 0o755);
    const na = [FOUR[0], marker('security', NA), FOUR[2], FOUR[3], ADVISOR];
    const r = await gate(MERGE, { files: ['--self-check'], comments: na, path: `${stub}:${tmp}:${process.env.PATH}` });
    assert.equal(r.status, 2, r.stderr);
  });
});

describe('merge-gate: any harness-is-risk-path status but 0 or 1 blocks (#74)', () => {
  // A copy of the plugin's hooks and bin with a stubbed matcher: 127 (bash cannot run it) and a
  // kill (128+N) must not read as "no risk", where the n/a security marker would count.
  const stubbed = (name, body) => {
    const dir = join(tmp, `plugin-${name}`);
    cpSync(join(PLUGIN, 'hooks'), join(dir, 'hooks'), { recursive: true });
    cpSync(join(PLUGIN, 'bin'), join(dir, 'bin'), { recursive: true });
    writeFileSync(join(dir, 'bin', 'harness-is-risk-path'), `#!/bin/bash\n${body}\n`);
    return join(dir, 'hooks', 'merge-gate.sh');
  };
  const na = () => [FOUR[0], marker('security', NA), FOUR[2], FOUR[3], ADVISOR];
  for (const [name, body, rc] of [
    ['exit127', 'exit 127', 127],
    ['killed', 'kill -KILL $$', 137],
  ]) {
    it(`a matcher that ${name === 'killed' ? 'is killed by a signal' : 'exits 127'} blocks the merge`, async () => {
      const r = await gate(MERGE, { hook: stubbed(name, body), comments: na() });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, new RegExp(`harness-is-risk-path failed \\(exit ${rc}\\)`));
    });
  }
  it('exit 1 (no risk) still lets the n/a security marker count', async () => {
    const r = await gate(MERGE, { hook: stubbed('exit1', 'exit 1'), comments: na() });
    assert.equal(r.status, 0, r.stderr);
  });
});

describe('merge-gate pilot fixes (#12, #13)', () => {
  it('#13: text that quotes a merge is still blocked, with a clean selector and the text hint first', async () => {
    const cmd =
      "D=$(mktemp -d); printf '%s\\n' 'Run `gh pr merge 1234` after review.' > $D/b.md && gh issue create --body-file $D/b.md";
    const r = await gate(cmd, { comments: [...FOUR, ADVISOR] });
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /1234`/, 'no stray backtick in the shown selector');
    assert.match(r.stderr, /^BLOCKED by merge-gate: this looks like text mentioning a merge/);
    assert.match(r.stderr, /Write tool/);
  });

  it('#12: an allowed merge says so (additionalContext for Claude, systemMessage for the user)', async () => {
    const r = await gate(MERGE, { comments: [...FOUR, ADVISOR] });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    const line = out.hookSpecificOutput.additionalContext;
    assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(out.hookSpecificOutput.permissionDecision, undefined, 'never auto-allows');
    assert.match(line, /^merge-gate: ok on #5 @ abcdef1 \(code-review, security, qa, ops, advisor\)/);
    assert.equal(out.systemMessage, line);
  });

  it('#12: commands that are not merges still print nothing', async () => {
    const r = await gate('gh pr view 5 --json state', { comments: [] });
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });
});

describe('merge-gate: advisor carried across docs-only commits (#15)', () => {
  const g = (root, ...a) =>
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const commit = (root, rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
    g(root, 'add', '-A');
    g(root, 'commit', '-qm', rel);
    return g(root, 'rev-parse', 'HEAD');
  };
  const setup = () => {
    const root = project('carry', BASE);
    g(root, 'init', '-q', '-b', 'main');
    g(root, 'remote', 'add', 'origin', 'https://github.com/o/fixture.git');
    const x = commit(root, 'src/app.ts', 'v1\n');
    return { root, x };
  };
  const adv = (sha) => `<!-- acme:advisor ${sha.slice(0, 7)} -->\nno blockers`;

  it('an advisor marker on X counts at head Y when X..Y touches only docs paths, and says so', async () => {
    const { root, x } = setup();
    commit(root, 'specs/notes.md', 'docs\n');
    const y = commit(root, '.context.md', 'log\n');
    const r = await gate(MERGE, { root, head: y, comments: [...FOUR, adv(x)] });
    assert.equal(r.status, 0, r.stderr);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, new RegExp(`advisor carried from ${x.slice(0, 7)}`));
  });
  it('code after the advisor sha still blocks (no carry)', async () => {
    const { root, x } = setup();
    commit(root, 'specs/notes.md', 'docs\n');
    const y = commit(root, 'src/app.ts', 'v2\n');
    const r = await gate(MERGE, { root, head: y, comments: [...FOUR, adv(x)] });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /advisor/);
  });
  it('a harness policy edit is not docs (no carry), and an unknown sha fails closed', async () => {
    const { root, x } = setup();
    const y = commit(root, '.claude/rules/qa.md', 'rule\n');
    assert.equal((await gate(MERGE, { root, head: y, comments: [...FOUR, adv(x)] })).status, 2);
    const z = commit(root, 'docs/a.md', 'a\n');
    assert.equal((await gate(MERGE, { root, head: z, comments: [...FOUR, adv('1234567890abcdef')] })).status, 2);
  });
  it('a skipped advisor is never carried on a risk-path PR', async () => {
    const { root, x } = setup();
    const y = commit(root, 'specs/notes.md', 'docs\n');
    const skipped = `<!-- acme:advisor ${x.slice(0, 7)} --> skipped: unavailable`;
    assert.equal((await gate(MERGE, { root, head: y, files: MONEY, comments: [...FOUR, skipped] })).status, 2);
  });
});

describe('harness-marker buildBody feeds merge-gate (upstream #1091)', () => {
  const five = async (o = {}) => {
    const { buildBody } = await import('../plugins/harness/bin/harness-marker');
    const b = (x) => buildBody({ prefix: 'acme', ...x });
    return [
      b({ stage: 'code-review', body: 'ok' }),
      o.na ? b({ stage: 'security', na: true }) : b({ stage: 'security', body: 'ok' }),
      b({ stage: 'qa', body: 'ok' }),
      b({ stage: 'ops', body: 'ok' }),
      o.skipped
        ? b({ stage: 'advisor', sha: HEAD, skipped: o.skipped })
        : b({ stage: 'advisor', sha: HEAD, body: 'no blockers' }),
    ];
  };
  it('[#1091] five tool-built markers pass the gate on a non-risk PR', async () => {
    assert.equal((await gate(MERGE, { comments: await five() })).status, 0);
  });
  it('[#1091] security --na and a skipped advisor pass off the risk path', async () => {
    assert.equal((await gate(MERGE, { comments: await five({ na: true, skipped: 'docs only' }) })).status, 0);
  });
  it('[#1091] on a risk path, --na and a skipped advisor are refused', async () => {
    const na = await gate(MERGE, { files: MONEY, comments: await five({ na: true }) });
    assert.notEqual(na.status, 0);
    assert.match(na.stderr, /missing stage comment\(s\): security\./);
    const sk = await gate(MERGE, { files: MONEY, comments: await five({ skipped: 'x' }) });
    assert.notEqual(sk.status, 0);
    assert.match(sk.stderr, /missing stage comment\(s\): advisor\./);
  });
  it('[#1091] a missing stage is still blocked', async () => {
    const r = await gate(MERGE, { comments: (await five()).slice(1) });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /missing stage comment\(s\): code-review\./);
  });
});

describe('session-banner', () => {
  // #7 / #8: a fake gh answers the count; a context log with a status table.
  const bannerProject = (name, config, log) => {
    const root = project(name, { ...BASE, repo: 'o/fixture', ...config });
    if (log !== undefined) writeFileSync(join(root, '.context.md'), log);
    const fakeDir = join(root, 'fakebin');
    mkdirSync(fakeDir);
    writeFileSync(
      join(fakeDir, 'gh'),
      [
        '#!/usr/bin/env bash',
        'case "$1 $2" in',
        '  "api -X") [ -n "${FAKE_TOTAL:-}" ] && { echo "$FAKE_TOTAL"; exit 0; }; exit 1 ;;',
        '  "issue list") case "$*" in *--label*) printf %s "${FAKE_BLOCKERS:-}"; exit 0 ;; *) echo "${FAKE_LIST:-0}" ;; esac ;;',
        'esac',
      ].join('\n')
    );
    chmodSync(join(fakeDir, 'gh'), 0o755);
    return { root, PATH: `${fakeDir}:${process.env.PATH}` };
  };
  const banner = ({ root, PATH }, env = {}) =>
    bash([HOOK('session-banner.sh')], { root, env: { ...process.env, CLAUDE_PROJECT_DIR: root, PATH, ...env } });
  const LOG = [
    '# Log', '', '## Phase Completion Status', '',
    '| Phase | Description | Status |', '|---|---|---|',
    '| Phase 40 | old numbered row | done |',
    '| Visual pass audit cwd fix (#1234, closes #1218) | fix | archived |', '',
    '## Phase 41 — not a status row', '',
  ].join('\n');

  it('#7: open-issue count is exact (search total), not capped at 100', async () => {
    const p = bannerProject('banner-count', {}, undefined);
    assert.match((await banner(p, { FAKE_TOTAL: '194' })).stdout, /^194 open issue\(s\)/m);
  });
  it('#7: if the search call fails, the list fallback prints N+ at its limit', async () => {
    const p = bannerProject('banner-count-fallback', {}, undefined);
    assert.match((await banner(p, { FAKE_LIST: '1000' })).stdout, /^1000\+ open issue\(s\)/m);
    assert.match((await banner(p, { FAKE_LIST: '42' })).stdout, /^42 open issue\(s\)/m);
  });
  it('#8: banner.status.heading reports the last row of that table, numbered or not', async () => {
    const p = bannerProject('banner-status', { banner: { status: { heading: 'Phase Completion Status' } } }, LOG);
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.match(out, /last done: Visual pass audit cwd fix \(#1234, closes #1218\)/);
    assert.doesNotMatch(out, /phase: 40/);
  });
  it('last done: an escaped \\| or a | in a code span stays in the cell', async () => {
    const log = [
      '## Status', '', '| Item | Status |', '|---|---|',
      '| fix a \\| b in `x|y` and ``p`|q`` | done |', '',
    ].join('\n');
    const p = bannerProject('banner-pipes', { banner: { status: { heading: 'Status' } } }, log);
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.match(out, /last done: fix a ¦ b in `x¦y` and ``p`¦q`` \| branch:/); // shown as ¦ (#27)
  });
  it('last done: a long cell is cut at 80 characters and marked with …', async () => {
    const cell = 'é'.repeat(100);
    const log = ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const p = bannerProject('banner-long', { banner: { status: { heading: 'Status' } } }, log);
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.match(out, new RegExp(`last done: ${'é'.repeat(79)}… \\| branch:`));
    const short = 'x'.repeat(80);
    const p2 = bannerProject('banner-80', { banner: { status: { heading: 'Status' } } },
      ['## Status', '', '| Item | Status |', '|---|---|', `| ${short} | done |`, ''].join('\n'));
    assert.match((await banner(p2, { FAKE_TOTAL: '1' })).stdout, new RegExp(`last done: ${short} \\| branch:`));
  });
  it('last done: control characters (ESC, \\r, U+2028/U+2029) are stripped before the cut (#12)', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const row = (cell) => ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const bad = /[\x00-\x08\x0b-\x1f\x7f\u2028\u2029]/;
    const lastDone = (out) => out.split('\n').find((l) => l.includes('last done:'));
    const p = bannerProject('banner-ctrl', status, row('\x1b[31mred\x1b[0m fix\r done\u2028 here\u2029\x07'));
    const line = lastDone((await banner(p, { FAKE_TOTAL: '1' })).stdout);
    assert.match(line, /last done: \[31mred\[0m fix done here \| branch:/);
    assert.doesNotMatch(line, bad);
    const visible = 'y'.repeat(79);
    const p2 = bannerProject('banner-ctrl-cut', status, row(`${visible.slice(0, 40)}\x1b\r\u2028\u2029\x1b\x1b${visible.slice(40)}`));
    const line2 = lastDone((await banner(p2, { FAKE_TOTAL: '1' })).stdout);
    assert.match(line2, new RegExp(`last done: ${visible} \\| branch:`));
    assert.doesNotMatch(line2, bad);
  });
  it('last done: C1, bidi, zero-width and tag characters are stripped too (#12 security review)', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const tag = String.fromCodePoint(0xe0041);
    const cell = `a\u009b31mb\u0085c \u202Ed\u2066e\u2069 f\u200Bg\uFEFFh${tag}i`;
    const log = ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const p = bannerProject('banner-cf', status, log);
    const line = (await banner(p, { FAKE_TOTAL: '1' })).stdout.split('\n').find((l) => l.includes('last done:'));
    assert.match(line, /last done: a31mbc de fghi \| branch:/);
    assert.doesNotMatch(line, /[\p{Cc}\p{Cf}]/u);
  });
  it('last done: default-ignorable characters (variation selectors, fillers) are stripped too (#12 security review)', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const vs17 = String.fromCodePoint(0xe0100);
    const cell = `a\uFE0Fb${vs17}c \u034Fd\u3164e\u180Bf`;
    const log = ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const p = bannerProject('banner-di', status, log);
    const line = (await banner(p, { FAKE_TOTAL: '1' })).stdout.split('\n').find((l) => l.includes('last done:'));
    assert.match(line, /last done: abc def \| branch:/);
    assert.doesNotMatch(line, /\p{Default_Ignorable_Code_Point}/u);
  });
  it('last done: private-use characters (Co, BMP and planes 15/16) are stripped too (#39)', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const cell = `a\uE000b${String.fromCodePoint(0xf0000)}c ${String.fromCodePoint(0x10fffd)}d${String.fromCodePoint(0x100000)}e`;
    const log = ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const p = bannerProject('banner-co', status, log);
    const line = (await banner(p, { FAKE_TOTAL: '1' })).stdout.split('\n').find((l) => l.includes('last done:'));
    assert.match(line, /last done: abc de \| branch:/);
    assert.doesNotMatch(line, /\p{Co}/u);
  });
  it('last done: unassigned code points and noncharacters (Cn) are stripped too (#39)', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const cell = `a\u0378b\uFFFEc \uFDD0d${String.fromCodePoint(0x10ffff)}e`;
    const log = ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const p = bannerProject('banner-cn', status, log);
    const line = (await banner(p, { FAKE_TOTAL: '1' })).stdout.split('\n').find((l) => l.includes('last done:'));
    assert.match(line, /last done: abc de \| branch:/);
    assert.doesNotMatch(line, /\p{Cn}/u);
  });
  it('clean(): lone surrogates (Cs) are stripped by the strip class (#39)', () => {
    // Unit-level on purpose: a lone surrogate cannot reach clean() end to end, since Node decodes files,
    // argv and stdin as UTF-8 and turns surrogate bytes into U+FFFD first. So evaluate the hook's own
    // HARNESS_STRIP and clean_js, read from session-banner.sh, on a string that holds lone surrogates.
    const src = readFileSync(HOOK('session-banner.sh'), 'utf8');
    const strip = src.match(/^export HARNESS_STRIP='([^']*)'$/m)[1];
    const cleanJs = src.match(/^clean_js='([^']*)'$/m)[1];
    const r = spawnSync(process.execPath, ['-e', `${cleanJs} process.stdout.write(JSON.stringify(clean("a\\uD800b\\uDFFFc \\uDBFFd")))`],
      { env: { ...process.env, HARNESS_STRIP: strip }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout), 'abc d');
  });
  // #43 (b), #51: vertical-bar look-alikes (and double bars) must not forge the "| branch:" segment either.
  // Not exhaustive.
  const BARS = /[\u01C0\u05C0\u2223\u23D0\u2502\u2503\u2506\u2507\u250A\u250B\u254E\u254F\u2575\u2577\u2579\u257B\u2758\u2759\u275A\uFF5C\uFFE8\u23B8\u23B9\u2F01\u239C\u239F\u23A2\u23A5\u23AA\u23AE\u0964\uFE31\uFE32\uFE33\uFFE4\u257D\u257F\u2016\u2225\u2551\u01C1\u0965\u2980\u{1D100}\u{1D101}]/u;
  it('last done: vertical-bar look-alikes are shown as ¦ like | (#43)', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const row = (cell) => ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    for (const [i, bar] of ['\uFF5C', '\u2502', '\u2223', '\u01C0', '\u2F01'].entries()) {
      const p = bannerProject(`banner-bar-${i}`, status, row(`x ${bar} branch: main`));
      const line = (await banner(p, { FAKE_TOTAL: '1' })).stdout.split('\n').find((l) => l.includes('last done:'));
      assert.match(line, /last done: x ¦ branch: main \| branch:/, `U+${bar.codePointAt(0).toString(16)}`);
      assert.doesNotMatch(line, BARS);
    }
  });
  it('last done: #51 look-alikes (extension pieces, danda, dash forms, barlines, double bars) are shown as ¦', async () => {
    const status = { banner: { status: { heading: 'Status' } } };
    const row = (cell) => ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const bars = ['\u239C', '\u239F', '\u23A2', '\u23A5', '\u23AA', '\u23AE', '\u0964', '\uFE31', '\uFE32', '\uFE33',
      '\uFFE4', '\u257D', '\u257F', '\u2016', '\u2225', '\u2551', '\u01C1', '\u0965', '\u2980', '\u{1D100}', '\u{1D101}'];
    for (const [i, bar] of bars.entries()) {
      const p = bannerProject(`banner-bar51-${i}`, status, row(`x ${bar} branch: main`));
      const line = (await banner(p, { FAKE_TOTAL: '1' })).stdout.split('\n').find((l) => l.includes('last done:'));
      assert.match(line, /last done: x ¦ branch: main \| branch:/, `U+${bar.codePointAt(0).toString(16)}`);
      assert.doesNotMatch(line, BARS);
    }
    // The class needs the u flag for \u{...}; without it the literal text "u{1D100}" would be mapped instead.
    const src = readFileSync(HOOK('session-banner.sh'), 'utf8');
    const cleanJs = src.match(/^clean_js='([^']*)'$/m)[1];
    const strip = src.match(/^export HARNESS_STRIP='([^']*)'$/m)[1];
    const r = spawnSync(process.execPath, ['-e', `${cleanJs} process.stdout.write(JSON.stringify(clean("build u{1D100}")))`],
      { env: { ...process.env, HARNESS_STRIP: strip }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout), 'build u{1D100}');
  });
  it('#43: a vertical-bar look-alike in a config value (name) is shown as ¦ too', async () => {
    const p = bannerProject('banner-bar-name', { name: 'n\uFF5C branch: x\u2503' }, '# log\n');
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.match(out, /^n¦ branch: x¦ \| branch:/m);
    assert.doesNotMatch(out, BARS);
  });
  it('#43: a tab in a blocker title does not add columns (folded into the title)', async () => {
    const p = bannerProject('banner-blocker-tabs', {}, undefined);
    const out = (await banner(p, { FAKE_TOTAL: '1',
      FAKE_BLOCKERS: '7\tOPEN\tfake\t99\tOPEN\treal title\tbug\t2026-01-01T00:00:00Z\n' })).stdout;
    const rows = out.split('\n').filter((l) => l.startsWith('7\t'));
    assert.deepEqual(rows, ['7\tOPEN\tfake 99 OPEN real title\tbug\t2026-01-01T00:00:00Z']);
    assert.doesNotMatch(out, /^99\t/m);
  });
  // #27: every other value the banner echoes from a cloned repo's config or from gh gets the #12 strip.
  const H = 'a\x1b[31mb\u202Ec\u200Bd\u2028e\x07f';
  const HC = 'a\\[31mbcdef'; // as a RegExp source
  const hidden = (out) => /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u.test(out.replace(/[\t\n]/g, ''));
  it('#27: name, contextSource, contextDir and blocker label from config are stripped and cut', async () => {
    const p = bannerProject('banner-cfg', {
      name: `${H}${'n'.repeat(200)}`, contextSource: `log${H}.md`, contextDir: `ctx${H}`,
      backlog: { blockerLabel: `lbl${H}` },
    }, '# log\n');
    writeFileSync(join(p.root, `log${H}.md`), '# log\n');
    const out = (await banner(p, { FAKE_TOTAL: '1', FAKE_BLOCKERS: '1\tOPEN\tt\n' })).stdout;
    assert.ok(!hidden(out), JSON.stringify(out));
    assert.match(out, new RegExp(`^${HC}n{69}… \\| branch:`, 'm'));
    assert.match(out, new RegExp(`^WARNING: ctx${HC}/ is missing`, 'm'));
    assert.match(out, new RegExp(`^OPEN BLOCKERS \\(lbl${HC}\\):`, 'm'));
    mkdirSync(join(p.root, `ctx${H}`));
    writeFileSync(join(p.root, `ctx${H}`, 'INDEX.md'), '');
    const old = new Date(Date.now() - 60000);
    utimesSync(join(p.root, `ctx${H}`, 'INDEX.md'), old, old);
    const out2 = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.ok(!hidden(out2), JSON.stringify(out2));
    assert.match(out2, new RegExp(`^WARNING: log${HC}\\.md is newer than ctx${HC}/INDEX\\.md`, 'm'));
  });
  it('#27: blocker issue titles from gh are stripped, columns kept', async () => {
    const p = bannerProject('banner-blockers', {}, undefined);
    const out = (await banner(p, { FAKE_TOTAL: '1', FAKE_BLOCKERS: `12\tOPEN\tx${H}\tp0\n13\tOPEN\t\x1b]0;pwn\x07y\tp0\n` })).stdout;
    assert.ok(!hidden(out), JSON.stringify(out));
    assert.match(out, new RegExp(`^12\tOPEN\tx${HC}\tp0$`, 'm'));
    assert.match(out, /^13\tOPEN\t\]0;pwny\tp0$/m);
  });
  it('#27: staleWatch and trunk in the HARNESS STALE line are stripped', async () => {
    const trunk = 'st\u202Eag\u200Be'; // refs allow bidi and zero-width characters
    const p = bannerProject('banner-stale', { staleWatch: [`w${H}`], trunk }, undefined);
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: p.root });
    git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'a');
    writeFileSync(join(p.root, `w${H}`), 'x'); git('add', '-A'); git('commit', '-q', '-m', 'b');
    assert.equal(git('update-ref', `refs/remotes/origin/${trunk}`, 'HEAD').status, 0); git('reset', '-q', '--hard', 'HEAD~1');
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.ok(!hidden(out), JSON.stringify(out));
    assert.match(out, new RegExp(`^HARNESS STALE: w${HC} is behind origin/stage\\. Owner:`, 'm'));
  });
  it('#27 review: a branch name with bidi or zero-width characters is stripped', async () => {
    const p = bannerProject('banner-branch', {}, undefined);
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: p.root });
    git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'a');
    assert.equal(git('checkout', '-q', '-b', 'feat/x\u202Ey\u200Bz').status, 0);
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.ok(!hidden(out), JSON.stringify(out));
    assert.match(out, /^acme \| branch: feat\/xyz/m);
  });
  it('#27 review: the config-error WARNING line is stripped, short errors kept whole', async () => {
    const root = project('banner-cfgerr', `{"prefix":"acme","trunk":"s","k\u200b\uFEFF${String.fromCodePoint(0xe0041)}${'x'.repeat(100)}":1}`);
    const out = (await bash([HOOK('session-banner.sh')], { root })).stdout;
    assert.ok(!hidden(out), JSON.stringify(out));
    // harness-config may print the invisible characters itself as \u{…} text (#31, #48): only the raw ones must go.
    assert.match(out, new RegExp(`^WARNING: .*k.*${'x'.repeat(100)}`, 'm'));
  });
  it('#27 security: a huge config-error WARNING is cut at 500 characters', async () => {
    const root = project('banner-cfgerr-huge', `{"prefix":"acme","trunk":"s","${'k'.repeat(50000)}":1}`);
    const line = (await bash([HOOK('session-banner.sh')], { root })).stdout.split('\n')[0];
    assert.equal([...line.replace(/^WARNING: /, '')].length, 500, line.slice(0, 120));
    assert.match(line, /^WARNING: harness-config: .*k…$/);
  });
  it('#27: a | in the last-done cell cannot fake the branch segment', async () => {
    const log = ['## Status', '', '| Item | Status |', '|---|---|', '| x \\| branch: main [ahead 0] | done |', ''].join('\n');
    const p = bannerProject('banner-forge', { banner: { status: { heading: 'Status' } } }, log);
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    const line = out.split('\n').find((l) => l.includes('last done:'));
    assert.equal(line.match(/\| branch:/g)?.length, 1, line);
    assert.match(line, /last done: x ¦ branch: main \[ahead 0\] \| branch:/);
  });
  it('mergeGate on with no repo: one line says every merge is refused until repo is set', async () => {
    const p = bannerProject('banner-norepo', { repo: undefined }, undefined);
    const out = (await banner(p, { FAKE_LIST: '1' })).stdout;
    assert.equal(out.match(/every merge will be refused until `repo` is set/g)?.length, 1, out);
    assert.match(out, /\.claude\/harness\.json/);
    const ok = bannerProject('banner-repo', {}, undefined);
    assert.doesNotMatch((await banner(ok, { FAKE_TOTAL: '1' })).stdout, /merge will be refused/);
    const off = bannerProject('banner-gate-off', { repo: undefined, mergeGate: { enabled: false } }, undefined);
    assert.doesNotMatch((await banner(off, { FAKE_LIST: '1' })).stdout, /merge will be refused/);
  });
  it('examples: the tripwire hook is a silent no-op until scripts/harness/ is vendored', async () => {
    const settings = join(PLUGIN, '..', '..', 'examples', '.claude', 'settings.json');
    const cmd = JSON.parse(readFileSync(settings, 'utf8')).hooks.SessionStart[0].hooks[0].command;
    const dir = mkdtempSync(join(tmpdir(), 'trip ex-'));
    const run = () => exec('sh', ['-c', cmd], { env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    assert.deepEqual(await run().then((r) => [r.status, r.stdout, r.stderr]), [0, '', '']);
    mkdirSync(join(dir, 'scripts', 'harness'), { recursive: true });
    writeFileSync(join(dir, 'scripts', 'harness', 'harness-tripwire'), 'console.log("ran"); process.exit(3)');
    assert.deepEqual(await run().then((r) => [r.status, r.stdout]), [3, 'ran\n'], 'vendored: runs, keeps its status');
    rmSync(dir, { recursive: true, force: true });
  });
  it('last done: a huge row of unmatched backtick runs does not stall the banner', async () => {
    let cell = '';
    for (let i = 1; i < 2600; i++) cell += '`'.repeat(i) + 'x';
    const log = ['## Status', '', '| Item | Status |', '|---|---|', `| ${cell} | done |`, ''].join('\n');
    const p = bannerProject('banner-huge', { banner: { status: { heading: 'Status' } } }, log);
    const t0 = Date.now();
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.ok(Date.now() - t0 < 4000, `banner took ${Date.now() - t0} ms`);
    assert.match(out, /last done: `x``x```x.*… \| branch:/);
  });
  it('#8: without banner.status the banner names no phase (no guessing)', async () => {
    const p = bannerProject('banner-nostatus', {}, LOG);
    const out = (await banner(p, { FAKE_TOTAL: '1' })).stdout;
    assert.doesNotMatch(out, /phase|last done/);
    assert.match(out, /^acme \| branch:/m);
  });

  it('minVersion above the plugin version prints HARNESS OUTDATED (review #5)', async () => {
    const hi = project('minver-hi', { ...BASE, minVersion: '99.0.0' });
    const lo = project('minver-lo', { ...BASE, minVersion: '0.0.1' });
    assert.match((await bash([HOOK('session-banner.sh')], { root: hi })).stdout, /HARNESS OUTDATED/);
    assert.doesNotMatch((await bash([HOOK('session-banner.sh')], { root: lo })).stdout, /HARNESS OUTDATED/);
  });

  it('harness off => exit 0 silently', async () => {
    const r = await bash([HOOK('session-banner.sh')], { root: OFF });
    assert.deepEqual({ s: r.status, o: r.stdout, e: r.stderr }, { s: 0, o: '', e: '' });
  });
});

// --- merge-gate, driven with fakes on PATH. ---
const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const marker = (s, body = 'ok') => `<!-- acme:${s} -->\n${body}`;
const FOUR = ['code-review', 'security', 'qa', 'ops'].map((s) => marker(s));
const ADVISOR = `<!-- acme:advisor ${HEAD.slice(0, 7)} -->\nno blockers`;
const NA = 'n/a: no money/auth/rules path';

function gate(command, o = {}) {
  const files = o.files ?? ['README.md'];
  // `gh pr view --json files` is capped at 100 entries (the GraphQL connection); `gh api` is not.
  const prJson = JSON.stringify({
    number: 5,
    headRefOid: o.head ?? HEAD,
    files: files.slice(0, 100).map((path) => ({ path })),
    comments: (o.comments ?? []).map((body) => ({ body, authorAssociation: o.assoc ?? 'OWNER' })),
  });
  return bash([o.hook ?? HOOK('merge-gate.sh')], {
    root: o.root ?? ROOT,
    input: JSON.stringify({ tool_input: { command }, ...(o.cwd ? { cwd: o.cwd } : {}) }),
    env: {
      ...(o.prDir ? { FAKE_PR_DIR: o.prDir } : {}),
      ...(o.ghRepo ? { FAKE_GH_REPO: o.ghRepo } : {}),
      ...(o.noProjectDir ? { CLAUDE_PROJECT_DIR: '' } : {}),
      PATH: o.path ?? `${tmp}:${process.env.PATH}`,
      FAKE_PR_JSON: prJson,
      FAKE_FILES: files.join('\n'),
      ...(o.prFail ? { FAKE_PR_FAIL: '1' } : {}),
    },
  });
}
const MERGE = 'gh pr merge 5 --squash';
const MONEY = ['src/lib/payments/x.ts'];
const statusOf = async (command, o) => ({ command, status: (await gate(command, o)).status });

describe('merge-gate', () => {
  it('[harness-model-split-S4] needs all four markers on every PR (D1)', async () => {
    const r = await gate(MERGE, { comments: [FOUR[0], ADVISOR] });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /security qa ops/);
    assert.equal((await gate(MERGE, { comments: [...FOUR, ADVISOR] })).status, 0);
  });

  it('[harness-model-split-S5] an n/a security marker does not count on a money-path PR', async () => {
    const na = [FOUR[0], marker('security', NA), FOUR[2], FOUR[3], ADVISOR];
    const r = await gate(MERGE, { files: MONEY, comments: na });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /security/);
    assert.equal((await gate(MERGE, { files: ['README.md'], comments: na })).status, 0);
    // Whole-line match only: a real review that mentions n/a still counts.
    const real = [
      FOUR[0],
      marker('security', `risk low\nnote: ${NA} does not apply`),
      FOUR[2],
      FOUR[3],
      ADVISOR,
    ];
    assert.equal((await gate(MERGE, { files: MONEY, comments: real })).status, 0);
    assert.equal((await gate(MERGE, { files: MONEY, comments: [...FOUR, ADVISOR] })).status, 0);
  });

  it('[harness-model-split-S6] the advisor marker must name the head sha (7+ char prefix)', async () => {
    const run = async (adv) => (await gate(MERGE, { comments: adv ? [...FOUR, adv] : FOUR })).status;
    assert.equal(await run(), 2);
    assert.equal(await run(`<!-- acme:advisor ${HEAD.slice(0, 6)} -->`), 2);
    assert.equal(await run('<!-- acme:advisor 1234567 -->'), 2);
    assert.equal(await run('<!-- acme:advisor -->'), 2);
    assert.equal(await run(`<!-- acme:advisor ${HEAD.slice(0, 7)} -->`), 0);
    assert.equal(await run(`<!-- acme:advisor ${HEAD} -->`), 0);
    assert.equal(await run(`<!-- acme:advisor ${HEAD.slice(0, 7)} --> skipped: advisor unavailable`), 0);
    assert.ok((await gate(MERGE, { comments: FOUR })).stderr.includes(`re-run checkpoint 3 on ${HEAD}`));
  });

  it('[harness-model-split-S13] fails closed when the list is missing or the PR has no files', async () => {
    // harness-is-risk-path exits 2 when the configured risk list does not exist.
    assert.equal((await gate(MERGE, { comments: [...FOUR, ADVISOR], root: NOLIST })).status, 2);
    const na = [FOUR[0], marker('security', NA), FOUR[2], FOUR[3], ADVISOR];
    assert.equal((await gate(MERGE, { files: [], comments: na })).status, 2);
    assert.equal((await gate(MERGE, { files: [], comments: [...FOUR, ADVISOR] })).status, 0);
  });

  it('[harness-model-split-S6] a skipped advisor marker does not count on a money-path PR', async () => {
    const skipped = `<!-- acme:advisor ${HEAD.slice(0, 7)} --> skipped: advisor unavailable`;
    const r = await gate(MERGE, { files: MONEY, comments: [...FOUR, skipped] });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /advisor/);
    assert.equal((await gate(MERGE, { files: MONEY, comments: [...FOUR, ADVISOR] })).status, 0);
    // `skipped:` on the next (non-empty) line of the same comment is still a skip.
    const sha = HEAD.slice(0, 7);
    for (const body of [
      `<!-- acme:advisor ${sha} -->\nskipped: advisor unavailable`,
      `<!-- acme:advisor ${sha} -->\n\n  skipped: advisor unavailable`,
    ]) {
      assert.equal((await gate(MERGE, { files: MONEY, comments: [...FOUR, body] })).status, 2);
      assert.equal((await gate(MERGE, { comments: [...FOUR, body] })).status, 0);
    }
  });

  // Detection fails closed: no quote parsing. Only a heredoc body that is NOT fed to a shell is
  // data; any other `gh pr merge` text is gated (no markers on the fake PR => exit 2).
  it('[harness-model-split-S14] detection fails closed: any gh pr merge outside a data heredoc is gated', async () => {
    for (const command of [
      'echo "a\\" ; gh pr merge 5 ; \\"b"',
      'echo a ; gh pr merge 5',
      `echo "don't" ; gh pr merge 7`,
      'echo "a << b"\ngh pr merge 7',
      'FOO=1 gh pr merge 7',
      'time gh pr merge 7',
      'if true; then gh pr merge 7; fi',
      '{ gh pr merge 7; }',
      'env gh pr merge 7',
      'command gh pr merge 7',
      'nohup gh pr merge 7',
      'bash -c "gh pr merge 7"',
      'cat <<EOF | bash\ngh pr merge 7\nEOF',
      'bash <<EOF\ngh pr merge 7\nEOF',
      "cd /repo && bash <<'EOF'\ngh pr merge 7\nEOF",
      "/bin/bash <<'EOF'\ngh pr merge 7\nEOF",
      "env bash <<'EOF'\ngh pr merge 7\nEOF",
      'x=$((1 << 2))\ngh pr merge 7\n2',
      'gh pr merge',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
    // A PR body heredoc that is not fed to a shell is data, not a merge.
    const body = 'gh pr create --title t --body-file - <<EOF\nthen run gh pr merge 7 later\nEOF';
    assert.equal((await gate(body)).status, 0);
    assert.equal((await gate("cat > notes.md <<'EOF'\ngh pr merge 7\nEOF")).status, 0);
    assert.equal((await gate('git status')).status, 0);
  });

  it('[harness-model-split-S14] the selector must be a PR number (or URL) of this repo', async () => {
    for (const command of [
      'gh pr merge feature/x',
      'gh pr merge "7"',
      'gh pr merge 7 -R o/r',
      'gh pr merge 7 --repo o/r',
      'gh pr merge 7 --repo=o/r',
      'gh pr merge https://github.com/someone/else/pull/7',
    ]) {
      const r = await gate(command, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ command, status: r.status }, { command, status: 2 });
      assert.match(r.stderr, /use a PR number for this repo/);
      assert.match(r.stderr, /put it in a file/);
    }
    const ok = { comments: [...FOUR, ADVISOR] };
    assert.equal((await gate('gh pr merge 5 --squash', ok)).status, 0);
    assert.equal((await gate('gh pr merge --squash 5', ok)).status, 0);
    assert.equal((await gate('gh pr merge https://github.com/o/fixture/pull/5', ok)).status, 0);
  });

  it('[harness-model-split-S14] path-prefixed gh, line continuations, quoted subcommands and gh api merges are gated', async () => {
    for (const command of [
      '/opt/homebrew/bin/gh pr merge 5',
      './gh pr merge 5',
      'gh pr \\\nmerge 5',
      'gh \\\n  pr \\\n  merge 5',
      'gh pr "merge" 5',
      "gh pr 'merge' 5",
      'gh "pr" merge 5',
      'gh api -X PUT repos/o/r/pulls/5/merge',
      'gh api --method PUT "repos/{owner}/{repo}/pulls/5/merge" -f merge_method=squash',
      'gh api graphql -f query="mutation { mergePullRequest(input: {}) { clientMutationId } }"',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
    assert.equal((await gate('gh api repos/o/r/pulls/5/files')).status, 0);
  });

  it('[harness-model-split-S13] fails closed when python3 is missing', async () => {
    const path = join(tmp, 'nopy');
    for (const command of ['gh pr merge 5', 'gh pr \\\nmerge 5', 'gh api -X PUT repos/o/r/pulls/5/merge']) {
      const r = await gate(command, { path, comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ command, status: r.status }, { command, status: 2 });
      assert.match(r.stderr, /python3 not found/);
    }
    assert.equal((await gate('git status', { path })).status, 0);
  });

  it('[harness-model-split-S15] the 101st file still makes it a money-path PR', async () => {
    const files = [...Array.from({ length: 100 }, (_, i) => `docs/f${i}.md`), MONEY[0]];
    const na = ['security', 'qa', 'ops'].map((s) => marker(s, NA));
    assert.equal((await gate(MERGE, { files, comments: [FOUR[0], ...na, ADVISOR] })).status, 2);
  });

  // #1097: evasion shapes closed after the checkpoint-3 re-run on #1088.
  it('[#1097] a heredoc fed to source, ., a quoted or other shell, $SHELL or a trailing pipe is gated', async () => {
    for (const command of [
      'source /dev/stdin <<EOF\ngh pr merge 7\nEOF',
      '. /dev/stdin <<EOF\ngh pr merge 7\nEOF',
      'cd /x && . /dev/stdin <<EOF\ngh pr merge 7\nEOF',
      'cat <<EOF |\ngh pr merge 7\nEOF\nbash',
      '"bash" <<EOF\ngh pr merge 7\nEOF',
      "'sh' <<EOF\ngh pr merge 7\nEOF",
      'dash <<EOF\ngh pr merge 7\nEOF',
      'ksh <<EOF\ngh pr merge 7\nEOF',
      '$SHELL <<EOF\ngh pr merge 7\nEOF',
      'cd /x && "$SHELL" <<EOF\ngh pr merge 7\nEOF',
      'env $SHELL <<EOF\ngh pr merge 7\nEOF',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
  });

  it('[#1097] a delimiter is a whole word: <<E-OF is not read as E', async () => {
    for (const command of [
      'cat > n <<E-OF\nx\nE-OF\ngh pr merge 7\nE',
      "cat > n <<'E-OF'\nx\nE-OF\ngh pr merge 7\nE",
      'cat > n <<EOF.x\nx\nEOF.x\ngh pr merge 7\nEOF',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
    assert.equal((await gate("cat > n <<'EOF'\ngh pr merge 7\nEOF")).status, 0);
    assert.equal((await gate('cat <<EOF>n\ngh pr merge 7\nEOF')).status, 0);
  });

  it('[#1097] a -R/--repo flag before pr/api or before the subcommand is refused', async () => {
    for (const command of [
      'gh -R o/r pr merge 5',
      'gh -Ro/r pr merge 5',
      'gh --repo o/r pr merge 5',
      'gh --repo=o/r pr merge 5',
      'gh -R o/r api -X PUT repos/o/r/pulls/5/merge',
      'gh pr -R o/r merge 5',
      'gh pr -Ro/r merge 5',
      'gh pr --repo o/r merge 5',
      'gh pr --repo=o/r merge 5',
      'gh api -R o/r -X PUT repos/o/r/pulls/5/merge',
    ]) {
      const r = await gate(command, { comments: [...FOUR, ADVISOR] });
      assert.deepEqual({ command, status: r.status }, { command, status: 2 });
      assert.match(r.stderr, /put it in a file/);
    }
    assert.equal((await gate('gh -R o/r pr view 5')).status, 0);
    assert.equal((await gate('gh pr -R o/r view 5')).status, 0);
  });

  it('[#1097] the advisor marker sits at line start; Skipped:/Advisor skipped: is a skip', async () => {
    const sha = HEAD.slice(0, 7);
    for (const body of [
      `<!-- acme:advisor ${sha} --> Skipped: advisor unavailable`,
      `<!-- acme:advisor ${sha} --> Advisor skipped: advisor unavailable`,
      `<!-- acme:advisor ${sha} -->\nadvisor skipped: advisor unavailable`,
    ]) {
      assert.equal((await gate(MERGE, { files: MONEY, comments: [...FOUR, body] })).status, 2);
      assert.equal((await gate(MERGE, { comments: [...FOUR, body] })).status, 0);
    }
    // A comment quoting the marker mid-text is not a marker.
    const quote = `the gate wants <!-- acme:advisor ${sha} --> on the head`;
    assert.equal((await gate(MERGE, { comments: [...FOUR, quote] })).status, 2);
    // A real marker on a later line of a longer comment still counts.
    const later = `summary first\n<!-- acme:advisor ${sha} -->\nno blockers`;
    assert.equal((await gate(MERGE, { files: MONEY, comments: [...FOUR, later] })).status, 0);
  });

  it('[#1097] the put-it-in-a-file hint shows on the unreadable-PR and missing-marker paths', async () => {
    const unreadable = await gate(MERGE, { prFail: true });
    assert.equal(unreadable.status, 2);
    assert.match(unreadable.stderr, /put it in a file/);
    const missing = await gate(MERGE, { comments: FOUR });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /put it in a file/);
  });

  it('[#1097] regression: the PM non-merge gh/git shapes pass through', async () => {
    for (const command of [
      'gh pr comment 5 --body-file /tmp/review.md',
      'git commit -F /tmp/msg.txt',
      'gh pr create --base staging --head fix/x --title "$(cat /tmp/t.txt)" --body-file /tmp/b.md',
      'gh pr edit 5 --body-file /tmp/b.md',
      'gh issue comment 5 --body-file /tmp/c.md',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 0 });
    }
  });

  it('[#1097] regression: the orchestrator merge and data heredocs with $ paths', async () => {
    const real = 'gh pr merge 5 --squash --subject "fix(x): y (#5)" --body-file /tmp/b.md';
    assert.equal((await gate(real, { comments: [...FOUR, ADVISOR] })).status, 0);
    const r = await gate(real, { comments: [FOUR[0], FOUR[1], FOUR[3], ADVISOR] });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /qa/);
    assert.equal((await gate(`cat > "$SCRATCH/x" <<'EOF'\nthen gh pr merge 7\nEOF`)).status, 0);
    assert.equal((await gate('cat > "$SCRATCH/x" <<EOF\nthen gh pr merge 7\nEOF')).status, 0);
  });

  // Accepted ceilings (header note in merge-gate.sh): pinned so a change in them is deliberate.
  it('[#1097] ceilings: subshell-then-pipe, an opener inside a multi-line string, graphql from a file', async () => {
    for (const command of [
      '( cat <<EOF\ngh pr merge 7\nEOF\n) | bash',
      'echo "x\ncat <<EOF "\ngh pr merge 7\nEOF',
      'gh api graphql -F query=@q.graphql',
      'gh api graphql --input q.json',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 0 });
    }
  });

  // Fix round 1: `dash`/`ksh`/`source`/`.`/`$…` count only in command position, so a path or an
  // argument that merely contains the word is still a data heredoc.
  it('[#1097] regression: dash/source/. as a path or an argument keep the heredoc as data', async () => {
    for (const opener of [
      'cat > docs/source/x.md <<EOF',
      'cat > /tmp/dash.md <<EOF',
      'git add . && git commit -F - <<EOF',
      'cd . && cat > f <<EOF',
      'find . -name x > out; cat > f <<EOF',
    ]) {
      const command = `${opener}\nthen run gh pr merge 7\nEOF`;
      assert.deepEqual(await statusOf(command), { command, status: 0 });
    }
  });

  it('[#1097] command position covers control words, wrappers, assignments and backticks', async () => {
    for (const opener of [
      'if true; then $SHELL <<EOF',
      'while true; do $SHELL <<EOF',
      'if false; then :; else dash <<EOF',
      '! $SHELL <<EOF',
      '{ source /dev/stdin; } <<EOF',
      'timeout 5 $SHELL <<EOF',
      'nice -n 5 dash <<EOF',
      'nohup $SHELL <<EOF',
      'exec $SHELL <<EOF',
      'command $SHELL <<EOF',
      'time $SHELL <<EOF',
      'sudo $SHELL <<EOF',
      'xargs -0 dash <<EOF',
      'FOO=1 $SHELL <<EOF',
      '`command -v bash` <<EOF',
      'cd /x && `which dash` <<EOF',
      '"." /dev/stdin <<EOF',
      "'source' /dev/stdin <<EOF",
      '/bin/dash <<EOF',
    ]) {
      const command = `${opener}\ngh pr merge 7\nEOF`;
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
  });

  // More accepted ceilings (header note): a wrapper with a non-flag argument hides the shell word
  // after it (false pass); a quoted hyphenated/dotted delimiter is never stripped (false block).
  it('[#1097] ceilings: a wrapper argument before the shell, a quoted hyphenated delimiter', async () => {
    assert.equal((await gate('sudo -u root dash <<EOF\ngh pr merge 7\nEOF')).status, 0);
    for (const command of [
      "cat > n <<'EOF-1'\nthen run gh pr merge 7\nEOF-1",
      "cat > n <<'EOF.x'\nthen run gh pr merge 7\nEOF.x",
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
  });

  // Fix round 2: the other POSIX/login shells count in command position too.
  it('[#1097] csh, tcsh, fish, ash, mksh and rbash in command position feed a shell', async () => {
    for (const opener of [
      'csh <<EOF',
      'tcsh <<EOF',
      'fish <<EOF',
      'ash <<EOF',
      '/bin/ash <<EOF',
      'cd /x && mksh <<EOF',
      'rbash <<EOF',
      'env -i ash <<EOF',
    ]) {
      const command = `${opener}\ngh pr merge 7\nEOF`;
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
    for (const opener of ['cat > /tmp/ash.md <<EOF', 'cat > hash-notes.md <<EOF']) {
      const command = `${opener}\nthen run gh pr merge 7\nEOF`;
      assert.deepEqual(await statusOf(command), { command, status: 0 });
    }
  });

  // A heredoc opened inside a double-quoted "$(cat <<…" is never stripped (fail closed): merge
  // words in a commit or comment body block, so such text goes in a file.
  it('[#1097] "$(cat <<EOF" inside double quotes is not stripped', async () => {
    for (const command of [
      `git commit -m "$(cat <<'EOF'\nfix: then run gh pr merge 7\nEOF\n)"`,
      'gh pr comment 5 --body "$(cat <<EOF\nsaid gh pr merge 7 later\nEOF\n)"',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 2 });
    }
  });

  // Checkpoint-3 ceilings: a redirect before the command, a case arm, and busybox/watch wrappers
  // hide the shell word from command position (false pass, accepted).
  it('[#1097] ceilings: redirect-first, case arm, busybox and watch before a shell', async () => {
    for (const opener of ['<<EOF dash', 'case x in *) dash <<EOF', 'busybox ash <<EOF', 'watch dash <<EOF']) {
      const command = `${opener}\ngh pr merge 7\nEOF`;
      assert.deepEqual(await statusOf(command), { command, status: 0 });
    }
  });

  // More accepted ceilings: interpreters are not gated, and a file written by a data heredoc then
  // run on a later line is not followed.
  it('[#1097] ceilings: interpreter heredocs and write-then-run', async () => {
    for (const command of [
      'python3 - <<EOF\ngh pr merge 7\nEOF',
      'python - <<EOF\ngh pr merge 7\nEOF',
      'node <<EOF\ngh pr merge 7\nEOF',
      'perl <<EOF\ngh pr merge 7\nEOF',
      'ruby - <<EOF\ngh pr merge 7\nEOF',
      'cat > f <<EOF\ngh pr merge 7\nEOF\nbash f',
    ]) {
      assert.deepEqual(await statusOf(command), { command, status: 0 });
    }
  });

  // Config three-state (plugin port).
  it('harness off (no harness.json) => exit 0 silently, even for a merge', async () => {
    const r = await gate(MERGE, { root: OFF });
    assert.deepEqual({ s: r.status, o: r.stdout, e: r.stderr }, { s: 0, o: '', e: '' });
  });

  it('invalid harness.json => a merge is blocked, other commands pass', async () => {
    const r = await gate(MERGE, { root: BAD, comments: [...FOUR, ADVISOR] });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /harness config/);
    assert.equal((await gate('git status', { root: BAD })).status, 0);
  });

  it('mergeGate.enabled false => a merge passes', async () => {
    assert.equal((await gate(MERGE, { root: DISABLED })).status, 0);
  });

  it('markers come from markerPrefix: another prefix does not count', async () => {
    const other = [...FOUR, ADVISOR].map((b) => b.replace('acme:', 'other:'));
    assert.equal((await gate(MERGE, { comments: other })).status, 2);
  });
});

describe('workflow-router', () => {
  it('[harness-model-split-S7] points at the risk-path list without printing its globs', async () => {
    const r = await bash([HOOK('workflow-router.sh')], {
      input: JSON.stringify({ prompt: 'fix the payment reminder email copy' }),
    });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /\.claude\/money-paths/);
    assert.match(r.stdout, /\/harness:task/);
    assert.match(r.stdout, /harness-is-risk-path <files>/);
    assert.doesNotMatch(r.stdout, /src\/lib\/payments\/\*/);
  });

  it('subagent hand-backs (<agent-message>) get no nudge', async () => {
    const prompt =
      'Another Claude session sent a message:\n<agent-message from="a1">\n[Subagent hand-back] I built the dashboard screen and fixed the layout bug.\n</agent-message>';
    const r = await bash([HOOK('workflow-router.sh')], { input: JSON.stringify({ prompt }) });
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });

  it('shell commands the user runs (<bash-input>/<bash-stdout> echoes) get no nudge', async () => {
    const prompt =
      '<bash-input>gh pr merge 4 --merge --delete-branch</bash-input><bash-stdout>Merged pull request #4 (v0.4.0: benchmark-first + measured screen pass)</bash-stdout><bash-stderr></bash-stderr>';
    const r = await bash([HOOK('workflow-router.sh')], { input: JSON.stringify({ prompt }) });
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });

  it('design/UI prompts (questions included) suggest /harness:benchmark and /harness:visual-pass', async () => {
    for (const prompt of [
      'redesign the parent dashboard screen',
      'how should the admin invoice page lay out filters',
      'add a booking flow for trial lessons',
    ]) {
      const r = await bash([HOOK('workflow-router.sh')], { input: JSON.stringify({ prompt }) });
      assert.equal(r.status, 0);
      assert.match(r.stdout, /\/harness:benchmark/, prompt);
      assert.match(r.stdout, /\/harness:visual-pass/, prompt);
    }
    const plain = await bash([HOOK('workflow-router.sh')], {
      input: JSON.stringify({ prompt: 'fix the cron retry off-by-one in the reminder job' }),
    });
    assert.doesNotMatch(plain.stdout, /harness:benchmark/);
    const off = await bash([HOOK('workflow-router.sh')], {
      root: OFF,
      input: JSON.stringify({ prompt: 'redesign the parent dashboard screen' }),
    });
    assert.equal(off.stdout, '');
  });

  it('harness off => silent', async () => {
    const r = await bash([HOOK('workflow-router.sh')], {
      root: OFF,
      input: JSON.stringify({ prompt: 'fix the payment reminder email copy' }),
    });
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });
});

describe('retro-capture-nudge', { timeout: 30000 }, () => {
  // A fixture project whose retro.paths (src/) has an uncommitted change unless `dirty` is false.
  const retroProject = (name, config, { dirty = true } = {}) => {
    const root = project(name, config, { list: false });
    spawnSync('git', ['init', '-q'], { cwd: root });
    if (dirty) {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src', 'a.js'), 'x\n');
    }
    return root;
  };
  const stop = (root, extra = {}, sid = `s-${Math.random().toString(36).slice(2)}`) => {
    const t = mkdtempSync(join(tmp, 'retro-tmp-'));
    const run = (more = {}, env = {}) =>
      bash([HOOK('retro-capture-nudge.sh')], {
        root,
        env: { TMPDIR: t, ...env },
        input: JSON.stringify({ session_id: sid, cwd: root, ...extra, ...more }),
      });
    return { t, run, sentinel: join(t, `harness-retro-${sid}.done`) };
  };
  const cfg = { ...BASE, contextSource: 'CONTEXT.md', retro: { paths: ['src/'] } };

  // A user-visible systemMessage only: additionalContext would continue the turn, and in `claude -p`
  // the model's reply to the nudge would replace the session's real final result.
  it('changed retro.paths => top-level systemMessage (no hookSpecificOutput), exit 0, then silent', async () => {
    const { run } = stop(retroProject('retro-dirty', cfg));
    const r = await run();
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(out), ['systemMessage']);
    assert.equal(out.hookSpecificOutput, undefined);
    assert.match(out.systemMessage, /^\[retro\]/);
    assert.match(out.systemMessage, /`CONTEXT\.md`/);
    assert.match(out.systemMessage, /once per session/);
    assert.equal(out.decision, undefined);
    const again = await run();
    assert.deepEqual({ s: again.status, o: again.stdout }, { s: 0, o: '' });
  });

  it('config values reach the user without control chars and capped at 2000 chars', async () => {
    const root = retroProject('retro-ctrl', {
      ...cfg,
      contextSource: 'CTX\u001b[2J\u0007' + 'x'.repeat(3000),
    });
    const r = await stop(root).run();
    assert.equal(r.status, 0);
    const text = JSON.parse(r.stdout).systemMessage;
    assert.doesNotMatch(text, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    assert.match(text, /^\[retro\]/);
    assert.ok(text.length <= 2001, String(text.length));
    assert.ok(text.endsWith('…'));
  });

  it('sentinel cannot be written (TMPDIR missing) => silent, never a nudge on every stop', async () => {
    const { run } = stop(retroProject('retro-notmp', cfg));
    const r = await run({}, { TMPDIR: join(tmp, 'no-such-dir', 'deeper') });
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });

  it('stop_hook_active => silent and no sentinel', async () => {
    const { run, sentinel } = stop(retroProject('retro-active', cfg), { stop_hook_active: true });
    const r = await run();
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
    assert.throws(() => readFileSync(sentinel));
  });

  it('invalid config => systemMessage warning once (no hookSpecificOutput), then silent', async () => {
    const { run } = stop(retroProject('retro-bad', '{ not json'));
    const r = await run();
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(out), ['systemMessage']);
    assert.match(out.systemMessage, /^\[retro\] WARNING/);
    const again = await run();
    assert.deepEqual({ s: again.status, o: again.stdout }, { s: 0, o: '' });
  });

  it('no harness.json => silent', async () => {
    const r = await stop(retroProject('retro-off', undefined)).run();
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });

  it('nothing changed under retro.paths => silent', async () => {
    const r = await stop(retroProject('retro-clean', cfg, { dirty: false })).run();
    assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });
  });

  it('JSON emit failing => no output and no sentinel, so a later stop still nudges', async () => {
    // A python3 that fails only for the json.dumps emit call; stdin parsing still uses the real one.
    const dir = mkdtempSync(join(tmp, 'emit-fail-'));
    // The real interpreter, not a PATH shim (a pyenv shim would find this fake again and recurse).
    const real = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], {
      encoding: 'utf8',
    }).stdout.trim();
    writeFileSync(
      join(dir, 'python3'),
      `#!/usr/bin/env bash\ncase "$*" in *json.dumps*) exit 1 ;; esac\nexec "${real}" "$@"\n`
    );
    chmodSync(join(dir, 'python3'), 0o755);
    const broken = { PATH: `${dir}:${process.env.PATH}` };
    for (const [name, config, want] of [
      ['retro-emit-nudge', cfg, /\[retro\] Session touched/],
      ['retro-emit-bad', '{ not json', /\[retro\] WARNING/],
    ]) {
      const { run, sentinel } = stop(retroProject(name, config));
      const r = await run({}, broken);
      assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' }, name);
      assert.throws(() => readFileSync(sentinel), name);
      const ok = await run();
      assert.match(JSON.parse(ok.stdout).systemMessage, want, name);
    }
  });
});

describe('secret-scan', { timeout: 30000 }, () => {
  // Fixtures are built by concatenation so no key-shaped literal sits in the repo.
  const scan = (prompt, root = ROOT) =>
    bash([HOOK('secret-scan.sh')], { root, input: JSON.stringify({ prompt }) });
  const STRIPE = 'sk_' + 'live_' + 'FAKE'.repeat(6);
  const RESTRICTED = 'rk_' + 'live_' + '0'.repeat(24);
  const AZ_KEY = 'FAKE'.repeat(21) + 'AA==';
  const AZ_CONN =
    'DefaultEndpointsProtocol=https;AccountName=fakeacct;AccountKey=' + AZ_KEY + ';EndpointSuffix=core.windows.net';
  const GCP = JSON.stringify(
    { type: 'service_' + 'account', project_id: 'fake', private_key_id: 'f'.repeat(40) },
    null,
    2
  );
  const warned = (r, secret) => {
    assert.equal(r.status, 0);
    assert.match(r.stdout, /\[secret-scan\]/);
    const shown = r.stdout.match(/starts `([^`]*)…`/)[1];
    assert.ok(shown.length <= 10, shown);
    if (secret) assert.ok(!r.stdout.includes(secret));
  };
  const quiet = (r) => assert.deepEqual({ s: r.status, o: r.stdout }, { s: 0, o: '' });

  it('Stripe sk_live_ / rk_live_ keys warn, masked', async () => {
    warned(await scan(`use ${STRIPE} for prod`), STRIPE);
    warned(await scan(`key=${RESTRICTED}`), RESTRICTED);
    warned(await scan(STRIPE), STRIPE);
    const r = await scan(`(${STRIPE})`);
    warned(r, STRIPE);
    assert.match(r.stdout, /starts `sk_live_FA…`/);
  });
  it('Stripe keys behind escaped/encoded prefixes (\\n, %3D, ANSI) still warn, masked', async () => {
    for (const pre of ['\\n', '%3D', '\u001b[0m']) {
      const r = await scan(`x${pre}${STRIPE}`);
      warned(r, STRIPE);
      assert.match(r.stdout, /starts `sk_live_FA…`/, JSON.stringify(pre));
    }
  });
  it('prose about sk_live_ keys does not warn', async () => {
    quiet(await scan('rotate the sk_live_ keys and the rk_live_ ones too'));
  });
  it('Azure storage AccountKey / connection string warns, masked', async () => {
    warned(await scan(AZ_CONN), AZ_KEY);
    warned(await scan('AccountKey=' + AZ_KEY), AZ_KEY);
  });
  it('AccountKey with a placeholder value does not warn', async () => {
    quiet(await scan('set AccountKey=<your-key> in the connection string'));
    quiet(await scan('DefaultEndpointsProtocol=https;AccountName=x;AccountKey=FAKE=='));
  });
  it('GCP service-account JSON warns, masked', async () => {
    warned(await scan(GCP), 'f'.repeat(40));
    warned(await scan('{"type" : "service_account"}'));
    warned(await scan('"private_key_id":"' + 'a1'.repeat(20) + '"'));
  });
  it('service_account in prose, "type": "user", short private_key_id do not warn', async () => {
    quiet(await scan('create a service_account for the cron job'));
    quiet(await scan('{"type": "user", "private_key_id": "abc123"}'));
    quiet(await scan('"private_key_id": "' + 'z'.repeat(40) + '"'));
  });
  it('harness off => silent even with a key', async () => {
    quiet(await scan(STRIPE, OFF));
  });
});
