#!/usr/bin/env bash
# PreToolUse hook on Edit|Write|NotebookEdit.
#
# Two jobs:
#   1. BLOCK (exit 2, any letter case, guardWrite.block globs included) writes to secrets, .git/*, .claude/harness.json, .claude/settings*.json, .githooks/*,
#      the risk-path list, the steer files and the project's `guardWrite.block` globs.
#   2. STEER (additionalContext) writes to risk-path files by restating the invariants
#      a fresh subagent would otherwise have to re-derive from scratch. The text comes from the
#      project: files named by `guardWrite.steer.risk` / `guardWrite.steer.strict`.
#
# Steering, not gating, on the risk paths: active phases edit those files constantly and a
# blocking hook there would be disabled within a day.
# Config: absent => off (exit 0); invalid => every write blocked (exit 2) until it is fixed. With config present,
# a payload it cannot read (no python3, bad JSON, wrong shape) or that names two different paths is blocked too
# (fails closed). A path with a control character is blocked whatever the config.
set -uo pipefail

payload=$(cat)

# A payload guard-write cannot read (no python3, bad JSON, wrong shape) or that names two different paths
# prints `BAD <why>`; only those wait for the config read before blocking, so a project without the harness
# is never blocked by them. CTRL (a control character) blocks before the config read. python3 -I: a json.py
# (or os.py) an agent writes into the project cannot shadow the stdlib (security review).
if ! command -v python3 >/dev/null 2>&1; then
  file_path="BAD python3 not found; guard-write needs it to read the tool payload. Install python3, or ask the user to make this edit by hand."
else
file_path=$(printf '%s' "$payload" | python3 -I -c '
import json, os, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print("BAD could not parse the tool payload as JSON."); sys.exit(0)
if not isinstance(d, dict): print("BAD could not parse the tool payload: it is not a JSON object."); sys.exit(0)
ti = d.get("tool_input", {})
if not isinstance(ti, dict): print("BAD tool_input is not an object."); sys.exit(0)
if any(k in ti and not isinstance(ti[k], (str, type(None))) for k in ("file_path", "notebook_path")):
    print("BAD the file path is not a string."); sys.exit(0)
# Two different paths: a benign file_path must not shadow a blocked notebook_path (security review).
if ti.get("file_path") and ti.get("notebook_path") and ti.get("file_path") != ti.get("notebook_path"): print("BAD the payload names two different paths (file_path and notebook_path). Ask the user to make this edit by hand."); sys.exit(0)
p = ti.get("file_path") or ti.get("notebook_path") or ""
# Two forms (security review): the lexical path (`docs/../secrets/x` normalised, symlinks kept) and the
# realpath (symlinks resolved). Blocks apply if EITHER matches, so neither `../` nor a symlink dodges one.
# A control character (e.g. a newline) would split the two lines below differently: refuse it.
if any(ord(c) < 32 or ord(c) == 127 for c in p): print("CTRL"); sys.exit(0)
if not p: print("NONE"); sys.exit(0)
print(os.path.normpath(os.path.abspath(p))); print(os.path.realpath(p))
' 2>/dev/null) || file_path="BAD the payload reader (python3) failed."
fi

if [ "$file_path" = CTRL ]; then
  echo "BLOCKED by guard-write: the file path contains a control character. Ask the user to write this file by hand." >&2
  exit 2
fi

# Only an explicit NONE (a payload with no path) passes; empty output means the reader failed silently.
[ "$file_path" = NONE ] && exit 0
[ -n "$file_path" ] || file_path="BAD the payload reader (python3) printed nothing."
unreadable=""; case "$file_path" in "BAD "*) unreadable="${file_path#BAD }"; file_path="" ;; esac
lexical_path=$(printf '%s\n' "$file_path" | sed -n 1p)
file_path=$(printf '%s\n' "$file_path" | sed -n 2p)

here="$(cd "$(dirname "$0")" && pwd)"; bin="$here/../bin"
cfg=$("$bin/harness-config" sh riskPaths guardWrite.block guardWrite.steer.risk guardWrite.steer.strict 2>&1)
case $? in
  0) eval "$cfg" ;;
  3) exit 0 ;;
  # Invalid config: block every write, harness.json included (it is hand-edit only, below).
  *) echo "BLOCKED by guard-write: $cfg Ask the user to fix .claude/harness.json by hand; agents never edit it." >&2; exit 2 ;;
esac
if [ -n "$unreadable" ]; then
  echo "BLOCKED by guard-write: $unreadable It fails closed." >&2
  exit 2
fi
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
root="$(cd "$root" 2>/dev/null && pwd -P || printf %s "$root")"  # match the realpath above
rel="${file_path#"$root"/}"
lexical_root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
lexical_rel="${lexical_path#"$lexical_root"/}"

# --- 1. Hard blocks -----------------------------------------------------------------
# Case-insensitive (macOS/Windows filesystems): `.Claude/Settings.json` is the same file.
shopt -s nocasematch
for cand in "$file_path" "$lexical_path"; do
case "$cand" in
  *.env|*.env.*)
    echo "BLOCKED: $cand holds secrets and is never edited by an agent. Ask the user to change it by hand." >&2
    exit 2
    ;;
  */.claude/harness.json|.claude/harness.json)
    echo "BLOCKED: .claude/harness.json is the harness's policy switchboard (merge gate, write blocks, steering). Ask the user to change it by hand." >&2
    exit 2
    ;;
  */.claude/settings*.json|.claude/settings*.json)
    echo "BLOCKED: $cand is a Claude Code permission file (.claude/settings*.json). A self-modifying harness cannot be reviewed. Ask the user to change it by hand." >&2
    exit 2
    ;;
  */.git|.git|*/.git/*|.git/*|*/.gitmodules|.gitmodules)
    echo "BLOCKED: $cand is git metadata (.git, its config and hooks, .gitmodules). Ask the user to change it by hand." >&2
    exit 2
    ;;
  */.githooks/*|.githooks/*)
    echo "BLOCKED: $cand is a git hook (the project's pre-push gate). Ask the user to change it by hand." >&2
    exit 2
    ;;
esac
done
# The risk-path list and steer files decide what gets the stronger gate: an agent must not widen its own
# exemption (security review 2026-12-19).
for f in "$HC_riskPaths" "$HC_guardWrite_steer_risk" "$HC_guardWrite_steer_strict"; do
  [ -n "$f" ] || continue
  # Also a nested copy (a lane under .claude/worktrees/, a sibling checkout): same relative path.
  if [[ "$rel" == "$f" || "$lexical_rel" == "$f" || "$file_path" == */"$f" || "$lexical_path" == */"$f" ]]; then
    echo "BLOCKED: $f is harness policy (risk-path list or steer file in .claude/harness.json). Ask the user to change it by hand." >&2
    exit 2
  fi
done
# ponytail: globs are space-separated in the config read, so a glob cannot contain a space.
set -f
for g in $HC_guardWrite_block; do
  # shellcheck disable=SC2053
  if [[ "$rel" == $g || "$file_path" == $g || "$lexical_rel" == $g || "$lexical_path" == $g ]]; then
    echo "BLOCKED: $file_path matches guardWrite.block ($g) in .claude/harness.json. Ask the user to change it by hand." >&2
    exit 2
  fi
done
set +f

shopt -u nocasematch  # the `# @strict-paths` marker is exact-case; strict_only's include globs are not (below)

# --- 2. Risk-path steering (paths: config riskPaths) ---------------------------------
# A path matched only by the `# @strict-paths` block (access, CSP, data layer, harness) gets the
# strict-path note; anything matched above it gets the risk-path invariants.
strict_only() {
    local line sec=pay pay=0 strict=0
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in '# @strict-paths'*) sec=strict; continue ;; esac
        line="${line%%#*}"; line="${line//[[:space:]]/}"
        { [ -z "$line" ] || [ "${line:0:1}" = "!" ]; } && continue
        # Include globs match any letter case, like harness-is-risk-path (#36).
        shopt -s nocasematch
        # shellcheck disable=SC2053
        if [[ "$rel" == $line ]]; then
            if [ "$sec" = pay ]; then pay=1; else strict=1; fi
        fi
        shopt -u nocasematch
    done < "$root/$HC_riskPaths"
    [ "$pay" = 0 ] && [ "$strict" = 1 ]
}

steer() { # $1 = steer file (root-relative); missing/unset => no injection
    [ -n "$1" ] || return 0
    [ -f "$root/$1" ] || { echo "guard-write: steer file $1 (in .claude/harness.json) is missing; no invariants injected." >&2; return 0; }
    python3 -I - "$root/$1" <<'PY'
import json, sys
print(json.dumps({
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "additionalContext": open(sys.argv[1]).read().rstrip("\n")
  }
}))
PY
}

if bash "$bin/harness-is-risk-path" "$rel" >/dev/null 2>&1 && strict_only; then
    steer "$HC_guardWrite_steer_strict"
elif bash "$bin/harness-is-risk-path" "$rel" >/dev/null 2>&1; then
    steer "$HC_guardWrite_steer_risk"
fi

exit 0
