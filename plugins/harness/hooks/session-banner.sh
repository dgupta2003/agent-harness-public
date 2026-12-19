#!/usr/bin/env bash
# SessionStart hook.
#
# Surface where we are, what branch we're on, whether the generated context fragments
# have gone stale, and what's open in the backlog — the things every cold session
# otherwise spends tool calls rediscovering.
#
# The backlog lives in GitHub Issues, not in the context log.
set -uo pipefail

cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
here="$(cd "$(dirname "$0")" && pwd)"; bin="$here/../bin"
cfg=$("$bin/harness-config" sh name repo trunk staleWatch contextSource contextDir backlog.blockerLabel minVersion banner.status.heading 2>&1)
case $? in
  0) eval "$cfg" ;;
  3) exit 0 ;;
  *) echo "WARNING: $cfg"; exit 0 ;;
esac
src="$HC_contextSource"; index="$HC_contextDir/INDEX.md"

# Last finished item (#8): the first cell of the last row of the table under the configured heading in
# the context log. Rows need not be numbered. No heading configured => say nothing rather than guess.
last=""
if [ -n "$HC_banner_status_heading" ] && [ -f "$src" ]; then
  last=$(HEADING="$HC_banner_status_heading" awk '
    /^#+ / { sub(/^#+ +/, ""); inside = ($0 == ENVIRON["HEADING"]); next }
    inside && /^\|/ && !/^\|[ :|-]+\|?[ ]*$/ { row = $0 }
    END { print row }' "$src" | awk -F'|' '{ gsub(/^ +| +$/, "", $2); print substr($2, 1, 80) }')
  case "$last" in Phase|"") last="" ;; esac  # only the header row => nothing finished yet
fi
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)
upstream=$(git status -sb 2>/dev/null | head -1 | grep -oE '\[(ahead|behind)[^]]*\]')

# Tripwire (plan advisor #3/#5): the project expects at least minVersion of this plugin.
if [ -n "$HC_minVersion" ]; then
  have=$(node -e 'console.log(require(process.argv[1]).version)' "$here/../.claude-plugin/plugin.json" 2>/dev/null)
  if ! node -e 'const [a,b]=process.argv.slice(1).map(v=>v.split(".").map(Number));for(let i=0;i<3;i++){if((a[i]||0)!==(b[i]||0))process.exit((a[i]||0)>(b[i]||0)?0:1)}' "${have:-0}" "$HC_minVersion"; then
    echo "HARNESS OUTDATED: plugin harness ${have:-unknown} < minVersion $HC_minVersion in .claude/harness.json. Run: claude plugin update harness@agent-harness"
  fi
fi

if [ -n "$last" ]; then
  echo "$HC_name — last done: $last | branch: ${branch:-unknown} ${upstream}"
else
  echo "$HC_name | branch: ${branch:-unknown} ${upstream}"
fi

# Stale harness (#1090, F1): this checkout's hooks/agents/scripts lag the trunk, so the session enforces
# old rules. No fetch here (hook timeout); uses whatever origin/<trunk> the last fetch left.
# Main checkout only: a lane worktree lags the trunk by design until it merges it.
git_dir=$(git rev-parse --path-format=absolute --git-dir 2>/dev/null)
common_dir=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
set -f
# shellcheck disable=SC2086
if [ -n "$git_dir" ] && [ "$git_dir" = "$common_dir" ] &&
  [ -n "$(git log --oneline -1 "HEAD..origin/$HC_trunk" -- $HC_staleWatch 2>/dev/null)" ]; then
  echo "HARNESS STALE: $HC_staleWatch is behind origin/$HC_trunk. Owner: git pull --ff-only"
fi
set +f

if [ -f "$src" ] && [ -f "$index" ]; then
  if [ "$src" -nt "$index" ]; then
    echo "WARNING: $src is newer than $index — fragments are STALE. Run: harness-gen-context"
  fi
elif [ -f "$src" ]; then
  echo "WARNING: $HC_contextDir/ is missing. Run: harness-gen-context"
fi

# Backlog. Blockers first and always; the rest only as a count, so a long backlog
# can't crowd out the phase/branch lines above.
blockers=$(gh issue list --label "$HC_backlog_blockerLabel" --state open --limit 20 2>/dev/null)
if [ -n "$blockers" ]; then
  echo "OPEN BLOCKERS ($HC_backlog_blockerLabel):"
  echo "$blockers"
fi

# Exact count (#7): the search API's total, not a capped list length. Fallback: list up to 1000, and
# say "1000+" at the limit so a capped number never reads as exact.
open_count=""
[ -n "$HC_repo" ] && open_count=$(gh api -X GET search/issues -f q="repo:$HC_repo is:issue is:open" --jq .total_count 2>/dev/null)
if ! [[ "$open_count" =~ ^[0-9]+$ ]]; then
  open_count=$(gh issue list --state open --limit 1000 --json number --jq 'length' 2>/dev/null)
  [ "$open_count" = 1000 ] && open_count="1000+"
fi
[ -n "$open_count" ] && echo "$open_count open issue(s) — gh issue list"

exit 0
