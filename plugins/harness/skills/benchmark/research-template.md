# <Topic>: benchmark of decisions

Research of <YYYY-MM-DD> for `<spec or proposal path>` (<issue>). Builds on `<earlier research doc>`
and does not repeat it. References: <products, design systems, standards> (from
`.claude/rules/benchmark.md` | chosen here because <reason>). Searches used generic terms only; nothing
about the project's client, people or data went into a search.

Status: **parity** (we do what the references do), **ahead** (stricter or more), **deviation** (we do
it differently; the row says whether that is justified and why), **gap** (baseline practice we lack;
the row says add now or defer). Source quality: *help* = vendor help/docs page read; *blog* = vendor
marketing or blog; *snippet* = search-result text only, page not read in full; *standard* = the
standard's own text.

## 1. <Area, e.g. Roles and access>

| # | Practice | Who does it | Our design | Status |
|---|---|---|---|---|
| R1 | <what established products/standards do> | <Product A: how ([help](url)). Product B: how ([snippet](url))> | <what we do or propose> | parity |
| R2 | | | | deviation, justified (<scale / security rule / invariant>) |
| R3 | | Not documented by any product found | | ahead (<why it is worth it>) |

## 2. <Area, e.g. Screens and UI patterns>

| # | Practice | Who does it | Our design | Status |
|---|---|---|---|---|
| U1 | <pattern, e.g. table with filters and bulk actions> | <design system: component ([help](url))> | <our screen> | parity |

## 3. UI stack (when the work picks libraries or components)

| Need | Mainstream option | Our choice | Status |
|---|---|---|---|
| <dialogs, tables, transitions> | <library and why it is standard> | <existing kit / new dependency> | parity / deviation (reason) |

## Changes this research asks for

1. <gap or unjustified deviation> → <recommended call: add now (acceptance check) / defer (issue)>.

## Sources not read in full

- <url>: <why (blocked, paywalled)>; used as *snippet*.
