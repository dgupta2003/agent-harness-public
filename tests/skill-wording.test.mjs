// Pins the scope wording ("Scope" / "Must not change") across the task pipeline, its "existing rule wins"
// precedence, and the existing tag rules it must not disturb. Prose drifts silently; this makes a removal fail CI (#11). Also pins the #21 routes for out-of-Scope polish and in-Scope pre-existing defects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Whitespace is normalised so a rewrap does not break a pin.
const read = (p) =>
  readFileSync(new URL(`../plugins/harness/${p}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test('task skill: Stage 0 states Scope and Must not change', () => {
  const stage0 = between(read('skills/task/SKILL.md'), '## Stage 0', '## Stage 1');
  assert.match(stage0, /\*\*Scope\*\*/);
  assert.match(stage0, /\*\*Must not change\*\*/);
});

test('task skill: HIGH loop-back asks first when the fix changes a gate', () => {
  const s = read('skills/task/SKILL.md');
  assert.match(s, /Any HIGH-severity security finding\*\*: loop straight back[^]*?a fix that changes a gate, stage or process asks the Owner first/);
});

test('task skill: checkpoint 3 asks about Scope', () => {
  const s = read('skills/task/SKILL.md');
  assert.match(s, /outside the stated Scope/);
  assert.match(s, /Must not change item/);
  assert.match(s, /outside Scope or a Must not change item is a BLOCKER, unless an existing rule wins/);
  assert.doesNotMatch(s, /out-of-Scope answer is `breaks:`/);
});

test('finding tags: out-of-scope change is breaks, gates are out of scope', () => {
  const s = read('skills/task/finding-tags.md');
  assert.match(s, /outside the stated Scope, or a different result for any Must not change item, is `breaks:`/);
  assert.match(s, /gate, stage or process/);
  assert.match(s, /approved `gap:`[^.]*widens Scope[^.]*update the Scope line/);
  assert.match(s, /unless the task is about that gate: stop and ask the Owner, even when it is a fix for a finding on the Scope or a HIGH or Security-floor fix/);
  assert.match(s, /the existing rule wins, except the gate stop above/);
});

test('finding tags: the security floor still wins inside Scope rules', () => {
  const s = read('skills/task/finding-tags.md');
  assert.match(s, /Security floor\.\*\* A HIGH security finding.*?is `breaks` whatever its tag/);
  assert.match(s, /Where this rule and an existing rule disagree \(Security floor, HIGH loop-back, sibling search, `gap:`\), the existing rule wins/);
  assert.doesNotMatch(s, /untouched code outside Scope is an Issue/);
  // #19: a pre-existing defect or an improvement noticed outside Scope is unrelated:, even on a changed line.
  assert.match(s, /Any other pre-existing defect or improvement noticed outside Scope, including one on a line this PR changes, is `unrelated:`/);
  assert.match(s, /\| `unrelated:` \| A real pre-existing defect or improvement outside this change's scope \|/);
});

test('task skill: PR body repeats Scope and Must not change', () => {
  const s15 = between(read('skills/task/SKILL.md'), '## Stage 1.5', '## Stage 2');
  assert.match(s15, /body repeats the Stage 0 Scope and Must not change lines/);
});

test('finding tags: existing rules kept', () => {
  const s = read('skills/task/finding-tags.md');
  assert.match(s, /`gap:` is for a real uncovered case/);
  assert.match(s, /may only raise severity/);
});

test('code review: reviewer b checks Must not change', () => {
  const b = between(read('skills/code-review/SKILL.md'), 'Reviewer b: spec fidelity', 'Reviewer c:');
  assert.match(b, /Must not change/);
  assert.match(b, /`breaks:`/);
  assert.match(b, /in addition to/);
  assert.match(b, /If no spec exists and the PR body has no Scope line/);
});

test('qa agent walks Must not change', () => {
  assert.match(read('agents/qa.md'), /Must not change[^.]*nothing to walk/);
});

test('fanout: lane briefs carry Scope and Must not change', () => {
  const s2 = between(read('skills/fanout/SKILL.md'), '## 2. Lanes', '## 3.');
  assert.match(s2, /Scope/);
  assert.match(s2, /Must not change/);
  assert.match(s2, /ask the orchestrator/);
  assert.match(s2, /a fix or question that changes a gate, stage or process: ask the orchestrator/);
  assert.match(s2, /a gate change always asks first/);
});

test('fanout: out-of-Scope findings route per finding-tags.md (#25)', () => {
  const s2 = between(read('skills/fanout/SKILL.md'), '## 2. Lanes', '## 3.');
  assert.match(s2, /a finding outside Scope is never a fix here: route it per finding-tags\.md \(polish: a `nit:` line; otherwise an Issue\)/);
  assert.doesNotMatch(s2, /a finding outside Scope is an Issue/);
});

// #11: instructions whose silent removal broke the pipeline before.
test('task skill: Stage 6 pushes held docs-only commits in one push (#11)', () => {
  const s6 = read('skills/task/SKILL.md').slice(read('skills/task/SKILL.md').indexOf('## Stage 6'));
  assert.match(s6, /push the held docs-only commits \(Final head\) in one push/);
});

test('task skill: Final head batches docs-only pushes into one last push (#11)', () => {
  const adv = between(read('skills/task/SKILL.md'), '### Advancing between stages', '### Finding triage');
  assert.match(adv, /push once, as the last push/);
});

test('task skill: Stage 2 security baseline is trunk-scoped (#11)', () => {
  const s2 = between(read('skills/task/SKILL.md'), '## Stage 2', '## Stage 3');
  assert.ok(s2.includes('git diff origin/<trunk>...<branch>'));
});

test('task skill: advisor marker sha is the pushed head (#11)', () => {
  const adv = between(read('skills/task/SKILL.md'), '**Advisor (checkpoints', '## Stage 0');
  assert.match(adv, /The `<sha>` is the PR's pushed head/);
});

test('code review: comment is posted via harness-marker --body-file (#11)', () => {
  const s4 = between(read('skills/code-review/SKILL.md'), '4. Finally', 'Examples of false positives');
  assert.ok(s4.includes('harness-marker <PR> code-review --body-file /dev/stdin'));
});

// #21: one stated route for each case.
test('finding tags: out-of-Scope polish is nit, in-Scope pre-existing defect on a changed line is breaks (#21)', () => {
  const s = read('skills/task/finding-tags.md');
  assert.match(s, /Polish outside Scope is `nit:`, not `unrelated:`/);
  assert.match(s, /A pre-existing defect inside Scope \(one the Scope line covers\) on a line this PR changes is `breaks:`: fixed in this PR \(Stages 2-4 and the PM raise it; `\/harness:code-review` drops it\)/);
  assert.match(s, /\| `nit:` \| Polish, including polish outside Scope \|/);
});

test('code review: step 3 drops out-of-Scope improvements consistently with finding-tags (#21)', () => {
  const s3 = between(read('skills/code-review/SKILL.md'), '3. Drop any finding', '4. Finally');
  assert.match(s3, /non-polish out-of-Scope improvements are dropped here/);
  assert.match(s3, /`breaks:` for a pre-existing defect inside Scope on a changed line/);
});

test('code review: merge policy is not a review finding (#54)', () => {
  const s = read('skills/code-review/SKILL.md');
  const s2 = between(s, '2. Launch 3 parallel agents', 'The three reviewers');
  assert.match(s2, /Merge policy is not a review finding/);
  assert.match(s2, /only by the orchestrator/);
  assert.match(s2, /CLAUDE\.md\/AGENTS\.md/);
  const c = between(s, 'Reviewer c:', '3. Drop any finding');
  assert.match(c, /merge-policy rules .* not audited here and not reported/);
});

test('code review: merge-policy line keeps gate-behaviour Scope findings (#54)', () => {
  const s2 = between(read('skills/code-review/SKILL.md'), '2. Launch 3 parallel agents', 'The three reviewers');
  assert.match(s2, /does not cover a diff that changes how a gate, stage or process works/);
});

test('code review: reviewer c keeps gate-behaviour Scope findings (#54)', () => {
  const c = between(read('skills/code-review/SKILL.md'), 'Reviewer c:', '3. Drop any finding');
  assert.match(c, /a diff that changes them is still reported under finding-tags\.md's Scope rule/);
});

test('fanout skill: Lanes no longer says Agent worktree isolation bases on HEAD, still names harness-lane', () => {
  const lanes = between(read('skills/fanout/SKILL.md'), '## 2. Lanes', '## 3');
  assert.doesNotMatch(lanes, /bases on HEAD/);
  assert.match(lanes, /harness-lane/);
});

test('session size: the rule is in the handoff skill, task and fanout point to it', () => {
  const rule = read('skills/handoff/SKILL.md').split('## Session size')[1];
  assert.match(rule, /From 80%:\*\* start no new task, stage or lane/);
  assert.match(rule, /By 85%:\*\* the work continues in a new session/);
  assert.match(rule, /Only one session writes to a worktree at a time/);
  for (const skill of ['task', 'fanout']) {
    const s = read(`skills/${skill}/SKILL.md`);
    assert.match(s, /[Ss]ession [Ss]ize"? in the `\/harness:handoff` skill/);
    assert.doesNotMatch(s, /8[05]%/);
  }
});
