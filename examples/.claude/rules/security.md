# Security rules (Acme Shop)

Read by `harness:security` on every risk-path change.

## Context to read
- `src/lib/auth/` — session and role checks.
- `docs/threat-model.md` — what an attacker wants here.

## Checklist
- Every API route under `src/app/api/` checks the session before reading the body.
- Queries are scoped to the caller's tenant; no admin client in request handlers.
- Webhooks verify the provider signature before parsing.
- No secrets in client bundles or `NEXT_PUBLIC_*` vars.
