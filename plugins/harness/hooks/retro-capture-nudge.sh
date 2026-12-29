#!/usr/bin/env bash
# Stop hook: nudge to persist durable learnings once real code work exists this session.
#
# The light half of ECC's continuous-learning `evaluate-session` idea (github.com/affaan-m/ecc) —
# a reminder, NOT a daemon. The stores already exist: the context log's "Known Issues / Watch Out
# For" (a fresh agent must read it before editing) and the file-based memory. This just stops the
# capture step from being silently skipped at session end. Non-blocking: always exit 0. Fires at
# most ONCE per session, and only when the branch has changed something under `retro.paths`
# (committed vs the trunk OR uncommitted) — no nag on read-only / planning sessions.
#
# Reads the Stop event JSON on stdin (session_id, cwd, stop_hook_active). Exit 0 = allow stop; we never
# block. Output is a top-level `{"systemMessage": ...}`: shown to the user, and it does NOT continue the
# turn. Stop `additionalContext` would continue it once, and in `claude -p` the model's reply to the
# nudge then replaced the session's final result, hiding the real task report. The stop_hook_active
# bail-out stays as a guard should another Stop hook continue the turn.
set -uo pipefail
INPUT=$(cat 2>/dev/null || true)
# Another Stop hook already continued the turn: stay silent this time (a later stop can still nudge).
ACTIVE=$(printf '%s' "$INPUT" | python3 -c "import sys,json
try: print(json.load(sys.stdin).get('stop_hook_active') is True)
except Exception: pass" 2>/dev/null || true)
[ "$ACTIVE" = True ] && exit 0
SESSION_ID=$(printf '%s' "$INPUT" | python3 -c "import sys,json
try: print(json.load(sys.stdin).get('session_id',''))
except Exception: pass" 2>/dev/null || true)
CWD=$(printf '%s' "$INPUT" | python3 -c "import sys,json
try: print(json.load(sys.stdin).get('cwd',''))
except Exception: pass" 2>/dev/null || true)
[ -z "$CWD" ] && CWD="$(pwd)"

# Once-per-session sentinel — nag at most once so this never spams a long session.
SENTINEL="${TMPDIR:-/tmp}/harness-retro-${SESSION_ID:-$(printf '%s' "$CWD" | shasum | cut -c1-12)}.done"
[ -f "$SENTINEL" ] && exit 0

# stdin text -> systemMessage JSON (json.dumps escapes quotes/newlines/backticks from config).
# The text carries harness.json values and harness-config errors to the user's terminal: C0/C1 control
# chars (bar \n, \t) are stripped and it is capped at 2000 chars. The sentinel is set only once the JSON
# exists (a failed emit cannot swallow the nudge), and nothing prints unless the sentinel was written
# (an unwritable TMPDIR would otherwise repeat the message on every stop).
emit() {
  local out
  out=$(python3 -c 'import sys,json,re
t = re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", "", sys.stdin.read())
if len(t) > 2000: t = t[:2000] + "\u2026"
print(json.dumps({"systemMessage": t}))' 2>/dev/null) || out=''
  [ -n "$out" ] || return 0
  touch "$SENTINEL" 2>/dev/null || return 0
  printf '%s\n' "$out"
}

here="$(cd "$(dirname "$0")" && pwd)"
cfg=$("$here/../bin/harness-config" sh trunk retro.paths contextSource 2>&1)
case $? in
  0) eval "$cfg" ;;
  3) exit 0 ;;
  *) printf '[retro] WARNING: %s\n' "$cfg" | emit; exit 0 ;;
esac

# Did this branch actually change retro.paths? (committed vs the trunk, or uncommitted in the tree)
set -f
# shellcheck disable=SC2086
CHANGED=$(git -C "$CWD" diff --name-only "$HC_trunk...HEAD" -- $HC_retro_paths 2>/dev/null | head -1)
# shellcheck disable=SC2086
[ -z "$CHANGED" ] && CHANGED=$(git -C "$CWD" status --porcelain -- $HC_retro_paths 2>/dev/null | head -1)
set +f
[ -z "$CHANGED" ] && exit 0

emit <<EOF
[retro] Session touched $HC_retro_paths. Before you wrap: did anything durable surface — a gotcha a future
agent must read before editing, a "don't do X here", a non-obvious invariant? If so, ask Claude to capture
it now so it isn't lost:
  • a constraint/gotcha → \`$HC_contextSource\` "Known Issues / Watch Out For" (the pipeline reads it)
  • a cross-session fact worth remembering → file-based memory
Skip if nothing durable came up. Non-blocking: this reminder appears once per session.
EOF
exit 0
