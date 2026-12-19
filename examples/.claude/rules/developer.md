# Developer rules (Acme Shop)

## Context to read
- `AGENTS.md`, then the spec named in the task.

## Be extra careful with
- Money math: integers in minor units, never floats.
- Migrations: additive only; a backfill is its own PR.

## Tests and build
- New behaviour gets a test that fails first. Run `npm test` and `npm run typecheck` before pushing.
