---
name: domain-modeling
description: Build and sharpen the project's domain model. Use when discussing domain terminology, editing CONTEXT.md, or recording or editing an ADR in docs/adr/.
---

<!-- Vendored + adapted from mattpocock/skills (MIT) engineering/domain-modeling. See LICENSES/ and docs/LINEAGE.md. -->

# Domain Modeling

Actively build and sharpen the project's domain model as you design: challenging terms, inventing edge-case scenarios, and writing the glossary and decisions down the moment they crystallise. (Merely *reading* `CONTEXT.md` for vocabulary is not this skill; this is for when you're changing the model.)

Project specifics (the domain terms in play, where the data model lives, which docs are committed,
personal-data rules) are under `## Domain modeling` in `.claude/rules/docs.md`. Read it first.

## Where things live

| Store | Holds | Not for |
|---|---|---|
| `CONTEXT.md` (root) | **Glossary only**: domain terms, one meaning each, words to avoid | implementation, specs, history |
| `docs/adr/NNNN-slug.md` | **Decisions**: hard to reverse, surprising, real trade-off | anything easily reversed or obvious |
| the context log (`harness-config get contextSource`) | invariants, gotchas, per-phase history an agent reads before editing code | glossary, decisions' rationale |
| GitHub Issues | work a human must do | decisions, terms |
| local memory | per-user preferences and session state | anything a subagent or another machine must know: move it to an ADR |

No real personal data in `CONTEXT.md` or an ADR: names are fine as examples, contact details never.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with `CONTEXT.md`, call it out immediately. "Your glossary defines 'cancellation' as X, but you seem to mean Y. Which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account': do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

Stress-test relationships with specific scenarios that probe edge cases and force precision about boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees (the data-model file the rules file names, or the project's type definitions). If you find a contradiction, surface it.

### Update CONTEXT.md inline

When a term is resolved, update `CONTEXT.md` right there, in the format in [CONTEXT-FORMAT.md](./CONTEXT-FORMAT.md). It is a glossary and nothing else: no implementation details.

### Offer ADRs sparingly

Only offer an ADR when all three are true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If any is missing, skip the ADR. Format: [ADR-FORMAT.md](./ADR-FORMAT.md). Number by scanning `docs/adr/` for the highest existing number.
