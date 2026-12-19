---
name: benchmark
description: Benchmark first. Before proposing any product, process, business-logic, data or UI decision to the owner, check how established products in the same category and public standards do it, and record each decision as parity, ahead, deviation or gap. Use when designing a feature, screen, flow, workflow, permission or data/process rule; when choosing a library, component kit or UI pattern; when writing a feature or design spec or a change proposal (it needs a `## Benchmark` section); and when grilling the owner with recommendations.
---

Never invent a product or UI decision from scratch. Find out how established products and public
standards handle it, then design: match them (parity), do better (ahead), differ on purpose
(deviation, with the reason), or note what we lack (gap). The owner sees the benchmark next to every
recommendation, so they never have to ask "how do others do this?"

## 1. References

Read `.claude/rules/benchmark.md` if it exists. It names, once per project, what to compare against:
category products (competitors and adjacent tools), design systems for UI (e.g. an admin-table system,
a forms/plain-language system), public standards (accessibility, security, money handling, domain
regulation), and any domain notes. Use those first.

No rules file: pick 3-5 sensible industry references yourself (the category leaders, one design system,
the relevant public standard such as WCAG 2.2, OWASP or NIST) and say in the output that you chose them
and the project should name its references in `.claude/rules/benchmark.md`.

UI: prefer a mainstream component library or the project's existing kit over hand-rolled widgets, and
cite the design-system pattern you follow (tables, filters, empty states, dialogs, forms).

## 2. Research

For each decision in the work (a screen, a rule, a permission, a default, a limit, a flow step):
1. Search with **generic terms only** ("grant review conflict of interest recusal", "admin table bulk
   actions pattern"). Never put the project's client, people, data, or internal names into a search.
2. Prefer vendor help-centre pages and the standard's own text over marketing. Tag every source:
   *help* (vendor help/docs page read), *blog* (vendor marketing or blog), *snippet* (search-result
   text only, page not read in full), or *standard* (the standard's own text).
3. Record who does it and how, with links. Where no product documents a practice, say so; that is
   itself a finding (often "ahead" or "decide").
4. Give a status:
   - **parity**: we do what the references do.
   - **ahead**: stricter or more than the references; say why it is worth it.
   - **deviation**: we do it differently; say whether it is justified (scale, a security rule, a
     project invariant) or not.
   - **gap**: a baseline practice we lack; recommend add now or defer.

## 3. Outputs

**(a) Spec section.** Every feature/design spec and change proposal gets `## Benchmark`, short:

```markdown
## Benchmark
References: <products / design systems / standards used> (from .claude/rules/benchmark.md | chosen here).
Research: docs/research/<date>-<slug>-benchmark.md

| Decision | Reference practice | Status |
|---|---|---|
| <decision> | <who does it, one line> | parity / ahead / deviation (justified: why) / gap (add now / defer) |
```

A pure fix or chore with no product decision writes one line instead:
`## Benchmark` then `n/a: <reason>` (e.g. `n/a: bug fix, restores spec'd behaviour`).

**(b) Research doc.** For non-trivial work (a new screen or flow, a new rule, more than two decisions,
or anything the owner will weigh) write `docs/research/<YYYY-MM-DD>-<slug>-benchmark.md` from
`research-template.md` in this skill's folder. Build on earlier docs in `docs/research/`; do not repeat
rows they already cover, link them.

**(c) Owner questions.** When grilling or asking the owner (`/harness:grilling` rounds, the gap batch,
spec open questions), put the benchmark next to each recommendation:

```
➡️ Recommend B. Benchmark: <Product X> and <Product Y> do B (help); <standard> requires it. A would be a deviation with no reason we can name.
```

A product-call `gap` found during review carries the benchmark behind its recommended call.

## 4. Enforcement

The harness spec checker requires a `## Benchmark` section in every new spec under `specs/` (except
`*.plan.md`) and every `specs/changes/<date>-<slug>/proposal.md` dated on or after `benchmark.since`,
when `benchmark.required` is true (the default). Read them with `harness-config get benchmark.required`
and `harness-config get benchmark.since`. A missing section fails the check; `n/a: <reason>` passes.

## Rules

- Benchmark before proposing, not after building. A recommendation without a reference is a guess;
  label it as one.
- Facts are your job: research, then ask the owner only for the decision.
- Keep the spec section short; detail lives in the research doc.
- Do not claim parity you have not checked; "snippet" sources are weaker, say so.
