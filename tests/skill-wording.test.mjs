// Pins the scope wording ("Scope" / "Must not change") across the task pipeline, plus two existing tag
// rules it must not disturb. Prose drifts silently; this makes a removal fail CI (#11, in part).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../plugins/harness/${p}`, import.meta.url), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test('task skill: Stage 0 states Scope and Must not change', () => {
  const stage0 = between(read('skills/task/SKILL.md'), '## Stage 0', '## Stage 1');
  assert.match(stage0, /\*\*Scope\*\*/);
  assert.match(stage0, /\*\*Must not change\*\*/);
});

test('task skill: checkpoint 3 asks about Scope', () => {
  const s = read('skills/task/SKILL.md');
  assert.match(s, /outside the stated Scope/);
  assert.match(s, /Must not change item/);
});

test('finding tags: out-of-scope change is breaks, gates are out of scope', () => {
  const s = read('skills/task/finding-tags.md');
  assert.match(s, /outside the stated Scope[^\n]*`breaks:`/);
  assert.match(s, /gate, stage or process/);
});

test('finding tags: existing rules kept', () => {
  const s = read('skills/task/finding-tags.md');
  assert.match(s, /`gap:` is for a real uncovered case/);
  assert.match(s, /may only raise severity/);
});

test('code review: reviewer b checks Must not change', () => {
  const b = read('skills/code-review/SKILL.md').split('\n').find((l) => l.includes('Reviewer b: spec fidelity'));
  assert.ok(b, 'reviewer b line');
  assert.match(b, /Must not change/);
  assert.match(b, /`breaks:`/);
});

test('qa agent walks Must not change', () => {
  assert.match(read('agents/qa.md'), /Must not change/);
});

test('fanout: lane briefs carry Scope and Must not change', () => {
  const s2 = between(read('skills/fanout/SKILL.md'), '## 2. Lanes', '## 3.');
  assert.match(s2, /Scope/);
  assert.match(s2, /Must not change/);
  assert.match(s2, /ask the orchestrator/);
});
