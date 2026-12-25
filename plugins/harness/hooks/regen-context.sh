#!/usr/bin/env bash
# PostToolUse hook on Edit|Write|NotebookEdit.
#
# The context log (config `contextSource`) is the single source of truth; `contextDir` is
# generated from it. The task skill mandates regenerating after every docs update, and the PM
# forgets whenever a session ends early. This makes it automatic.
set -uo pipefail

payload=$(cat)

file_path=$(printf '%s' "$payload" | python3 -I -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
ti = d.get("tool_input", {})
print(ti.get("file_path") or ti.get("notebook_path") or "")
' 2>/dev/null)
[ -z "$file_path" ] && exit 0

here="$(cd "$(dirname "$0")" && pwd)"; gen="$here/../bin/harness-gen-context"
cfg=$("$here/../bin/harness-config" sh contextSource contextDir 2>&1)
case $? in
  0) eval "$cfg" ;;
  3) exit 0 ;;
  *) echo "WARNING: $cfg"; exit 0 ;;
esac

case "$file_path" in
  *"$HC_contextSource") ;;
  *) exit 0 ;;
esac

cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -f "$gen" ] || exit 0

if out=$(node "$gen" 2>&1); then
  echo "Regenerated $HC_contextDir/ fragments from $HC_contextSource"
else
  echo "harness-gen-context FAILED — $HC_contextDir/ is now stale:" >&2
  echo "$out" >&2
fi
exit 0
