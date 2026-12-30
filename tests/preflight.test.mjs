// harness-preflight (#80): one ok/warn/fail line per machine check before a fan-out wave.
// vm_stat, uptime and ps are stubbed on PATH; memory on Linux comes from a $HARNESS_MEMINFO fixture.
// Disk and CPU count are the real machine's, so exit-0 cases pass a tiny --disk-per-lane.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, statSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = join(root, 'plugins/harness/bin/harness-preflight');
const GB_KB = 1024 * 1024;

// opts: vmstat (text, or null = vm_stat exits 1), meminfo (text, or null = missing file),
// load (number for uptime), ps (lines), psExit, cwdGone (run from a directory removed first: statfs fails).
function preflight(args, { vmstat = null, meminfo = null, load = 0, ps = [], psExit = 0, cwdGone = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  if (vmstat === null) stub('vm_stat', 'exit 1');
  else {
    writeFileSync(join(dir, 'vm_stat.txt'), vmstat);
    stub('vm_stat', `cat "${join(dir, 'vm_stat.txt')}"`);
  }
  stub('uptime', `echo "20:22  up 27 days, 23:03, 2 users, load averages: ${load.toFixed(2)} 1.00 1.00"`);
  writeFileSync(join(dir, 'ps.txt'), ps.map((l) => `${l}\n`).join(''));
  // $PPID is the preflight process itself, which must not count.
  stub('ps', `echo "$PPID /usr/local/bin/node"; cat "${join(dir, 'ps.txt')}"; exit ${psExit}`);
  const memPath = join(dir, 'meminfo');
  if (meminfo !== null) writeFileSync(memPath, meminfo);
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, HARNESS_MEMINFO: memPath };
  if (cwdGone) {
    const gone = mkdtempSync(join(tmpdir(), 'preflight-gone-'));
    return spawnSync('/bin/sh', ['-c', 'cd "$1" && rmdir "$1" && shift && exec "$@"', '_', gone, process.execPath, TOOL, ...args],
      { encoding: 'utf8', env });
  }
  return spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env });
}

const vmstat = (pageSize, free, inactive, spec) =>
  `Mach Virtual Memory Statistics: (page size of ${pageSize} bytes)\n` +
  `Pages free:                               ${free}.\n` +
  `Pages active:                             99999.\n` +
  `Pages inactive:                           ${inactive}.\n` +
  `Pages speculative:                        ${spec}.\n` +
  `Pages wired down:                         12345.\n`;
const meminfo = (kb) => `MemTotal:       16000000 kB\nMemFree:          100000 kB\nMemAvailable:   ${kb} kB\n`;
// Disk and load never bind: memory (1 GB per lane) is the binding minimum.
const LOOSE = ['--disk-per-lane=0.001', '--max-load=100000', '--mem-per-lane=1'];

test('tool exists and is executable', () => {
  assert.ok(statSync(TOOL).mode & 0o111, 'mode 755');
});

test('macOS vm_stat: free + inactive + speculative pages x page size', () => {
  // 4096-byte pages: 131072 + 262144 + 131072 = 524288 pages = 2 GB
  const r = preflight(LOOSE, { vmstat: vmstat(4096, 131072, 262144, 131072) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ok memory: 2\.00 GB/m);
  assert.match(r.stdout, /^recommended lanes: 2$/m);
});

test('Linux meminfo: MemAvailable wins over vm_stat', () => {
  const r = preflight(LOOSE, { meminfo: meminfo(3 * GB_KB), vmstat: vmstat(4096, 1, 1, 1) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ok memory: 3\.00 GB/m);
  assert.match(r.stdout, /^recommended lanes: 3$/m);
});

test('memory below lanes x per-lane floor fails, exit 2', () => {
  const r = preflight([...LOOSE, '--lanes=2'], { meminfo: meminfo(GB_KB) });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stdout, /^fail memory: 1\.00 GB/m);
  assert.match(r.stdout, /^recommended lanes: 1$/m);
});

test('1-min load over --max-load x CPUs fails, exit 2', () => {
  const r = preflight(['--disk-per-lane=0.001', '--max-load=1'], { meminfo: meminfo(64 * GB_KB), load: 9999 });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stdout, /^fail load: /m);
  assert.match(r.stdout, /^recommended lanes: 0$/m);
});

test('disk below floor fails, exit 2', () => {
  const r = preflight(['--disk-per-lane=1000000000', '--max-load=100000'], { meminfo: meminfo(64 * GB_KB) });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stdout, /^fail disk: /m);
});

test('unreadable disk (cwd removed) fails disk: unknown and recommends 0 lanes, exit 2 (#88)', () => {
  const r = preflight(LOOSE, { meminfo: meminfo(4 * GB_KB), cwdGone: true });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /^fail disk: unknown \(\w+\)$/m);
  assert.match(r.stdout, /^recommended lanes: 0$/m);
});

test('default --max-load is 2.0 per CPU: 1.5 per CPU passes (#89)', () => {
  const cpus = availableParallelism();
  const r = preflight(['--disk-per-lane=0.001', '--mem-per-lane=1'], { meminfo: meminfo(64 * GB_KB), load: cpus * 1.5 });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok load: [^\n]*, max 2$/m);
});

const PS = [
  '   11 /opt/a b/claude',
  '   12 claude',
  '   13 /usr/bin/node',
  '   14 Claude',
  '   15 /Applications/Claude.app/Contents/Frameworks/Claude Helper',
  '   16 claude-ios-sim',
  '   17 /usr/bin/disclaimer',
  '   18 node (vitest)',
  '   19 node-gyp',
];

test('sessions: exact basename claude / node (or a titled `node (x)`) counted, own pid left out', () => {
  const r = preflight(LOOSE, { meminfo: meminfo(4 * GB_KB), ps: PS });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ok sessions: 2 claude, 2 node/m);
});

test('--max-sessions below the claude count fails, exit 2', () => {
  const r = preflight([...LOOSE, '--max-sessions=1'], { meminfo: meminfo(4 * GB_KB), ps: PS });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stdout, /^fail sessions: 2 claude, 2 node, max 1 claude$/m);
});

test('--max-sessions at the claude count is ok, exit 0', () => {
  const r = preflight([...LOOSE, '--max-sessions=2'], { meminfo: meminfo(4 * GB_KB), ps: PS });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok sessions: 2 claude, 2 node, max 2 claude$/m);
});

test('--max-sessions over the ceiling recommends 0 lanes', () => {
  const r = preflight([...LOOSE, '--max-sessions=1'], { meminfo: meminfo(4 * GB_KB), ps: PS });
  assert.match(r.stdout, /^recommended lanes: 0$/m);
});

test('--max-sessions headroom (ceiling minus claude) caps the recommendation and warns lanes', () => {
  // 2 claude running, ceiling 3: room for 1 more lane; memory alone would allow 4
  const r = preflight([...LOOSE, '--lanes=2', '--max-sessions=3'], { meminfo: meminfo(4 * GB_KB), ps: PS });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn lanes: 2 planned, 1 recommended$/m);
  assert.match(r.stdout, /^recommended lanes: 1$/m);
});

test('ps failing warns, exit 0', () => {
  const r = preflight(LOOSE, { meminfo: meminfo(4 * GB_KB), psExit: 1 });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn sessions: unknown \(ps failed\)$/m);
  assert.doesNotMatch(r.stdout, /^fail /m);
});

test('ps failing with --max-sessions set fails sessions and recommends 0 lanes, exit 2', () => {
  const r = preflight([...LOOSE, '--max-sessions=1'], { meminfo: meminfo(4 * GB_KB), psExit: 1 });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stdout, /^fail sessions: unknown \(ps failed\), max 1 claude$/m);
  assert.match(r.stdout, /^recommended lanes: 0$/m);
});

test('bin header: ps failing warns, or fails when --max-sessions is set', () => {
  const s = readFileSync(TOOL, 'utf8').split('\n').slice(0, 20).map((l) => l.replace(/^\/\/\s*/, '')).join(' ').replace(/\s+/g, ' ');
  assert.match(s, /ps failing: warn, or fail \(0 lanes\) when --max-sessions is set/);
});

test('unknown memory source warns and is left out of the recommendation, exit 0', () => {
  const r = preflight(LOOSE, {});
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^warn memory: unknown/m);
  assert.match(r.stdout, /^recommended lanes: \d+$/m);
  assert.doesNotMatch(r.stdout, /^fail /m);
});

test('more lanes planned than recommended, nothing failed: warn lanes', { skip: availableParallelism() < 2 }, () => {
  // load = CPUs - 1.5 with --max-load=1: under the ceiling, room for floor(1.5) = 1 lane
  const load = availableParallelism() - 1.5;
  const r = preflight(['--lanes=2', '--disk-per-lane=0.001', '--max-load=1', '--mem-per-lane=1'],
    { meminfo: meminfo(64 * GB_KB), load });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok load: /m);
  assert.match(r.stdout, /^warn lanes: 2 planned, 1 recommended$/m);
  assert.match(r.stdout, /^recommended lanes: 1$/m);
});

test('recommended lanes is the last line', () => {
  const r = preflight(LOOSE, { meminfo: meminfo(5 * GB_KB) });
  assert.match(r.stdout.trimEnd().split('\n').at(-1), /^recommended lanes: 5$/);
});

for (const bad of ['--lanes=0', '--lanes=1.5', '--lanes=x', '--disk-per-lane=abc', '--disk-per-lane=0',
  '--mem-per-lane=-1', '--max-load=0', '--max-sessions=-1', '--max-sessions=1.5', '--bogus', '--lanes']) {
  test(`bad flag ${bad} exits 64 with a message`, () => {
    const r = preflight([bad], { meminfo: meminfo(4 * GB_KB) });
    assert.equal(r.status, 64, r.stdout);
    assert.ok(r.stderr.trim(), 'stderr names the problem');
  });
}

for (const bad of ['constructor=1', '__proto__=1', 'toString=1', 'hasOwnProperty=1']) {
  test(`inherited Object property ${bad} is an unknown flag, exit 64`, () => {
    const r = preflight([bad], { meminfo: meminfo(4 * GB_KB) });
    assert.equal(r.status, 64, r.stderr);
    assert.match(r.stderr, /unknown flag/);
  });
}

test('--self-check passes', () => {
  const r = spawnSync(process.execPath, [TOOL, '--self-check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

for (const argv of [['--self-check', '--lanes=2'], ['--lanes=2', '--self-check']]) {
  test(`--self-check with other args is an unknown flag, exit 64: ${argv.join(' ')}`, () => {
    const r = preflight(argv, { meminfo: meminfo(4 * GB_KB) });
    assert.equal(r.status, 64, r.stdout);
    assert.match(r.stderr, /unknown flag "--self-check"/);
  });
}

const flat = (p) => readFileSync(join(root, p), 'utf8').replace(/\s+/g, ' ');

test('fanout §1 Preflight runs harness-preflight, not --check-free alone', () => {
  const s = flat('plugins/harness/skills/fanout/SKILL.md');
  const p1 = s.slice(s.indexOf('## 1. Preflight'), s.indexOf('## 2.'));
  assert.match(p1, /harness-preflight --lanes=<lanes>/);
  assert.match(p1, /at most the `recommended lanes`[^.]*whatever the exit code/);
  assert.match(p1, /`warn lanes:`/);
  assert.match(p1, /harness-preflight --lanes=<lanes>(?:(?!- \[ \]).)*`--max-load=<n>`/);
  assert.doesNotMatch(p1, /--check-free/);
  // One bullet: the stop rule sits in the harness-preflight bullet, before the next checkbox.
  assert.match(p1, /harness-preflight --lanes=<lanes>(?:(?!- \[ \]).)*no `recommended lanes` line[^.]*64[^.]*stop: do not fan out/);
});

test('plugin README documents harness-preflight in its own section after the Contract', () => {
  const s = flat('plugins/harness/README.md');
  const i = s.indexOf('## Fan-out preflight');
  assert.ok(i > s.indexOf('### 4. Rules'), 'section after the Contract');
  const sec = s.slice(i);
  for (const f of ['--lanes', '--disk-per-lane', '--mem-per-lane', '--max-load', '--max-sessions', 'HARNESS_MEMINFO'])
    assert.ok(sec.includes(f), f);
  assert.match(sec, /exit[^.]*2/i);
  assert.match(sec, /64/);
  assert.match(sec, /own session/);
  assert.match(sec, /`warn lanes: N planned, M recommended`/);
  assert.match(sec, /- disk: (?:(?!- memory:).)*Unreadable: `fail` and 0 lanes/);
  assert.match(sec, /floored at 0/);
  assert.doesNotMatch(sec, /no check readable/);
  assert.match(sec, /`--max-load=2\.0`/);
  assert.doesNotMatch(sec, /Never a `fail`/);
  assert.match(sec, /`recommended lanes` is the smallest of[^.]*when `--max-sessions` is set[^.]*claude/);
  assert.match(sec, /`MemAvailable` from `\$HARNESS_MEMINFO` \(default `\/proc\/meminfo`\) when readable/);
  assert.match(sec, /without `MemAvailable`[^.]*`warn`[^.]*no `vm_stat` fallback/);
  assert.match(sec, /`ps` failing: `warn`, or `fail` and 0 lanes when `--max-sessions` is set/);
});

test('harness-preflight header: unreadable disk fails with 0 lanes, no --lanes fallback, --max-load=2.0', () => {
  const s = readFileSync(TOOL, 'utf8').replace(/^\/\/\s*/gm, '').replace(/\s+/g, ' ');
  const h = s.slice(0, s.indexOf('import '));
  assert.match(h, /disk statfs[^.]*; unknown: fail \(0 lanes\)/);
  assert.doesNotMatch(h, /none readable/);
  assert.match(h, /--max-load=2\.0/);
});

test('harness-worktree-gc --check-free comment does not call itself the pre-fan-out gate', () => {
  const s = readFileSync(join(root, 'plugins/harness/bin/harness-worktree-gc'), 'utf8');
  const line = s.split('\n').find((l) => l.includes('harness-worktree-gc --check-free=6'));
  assert.doesNotMatch(line, /pre-fan-out gate/);
  assert.match(line, /harness-preflight/);
});
