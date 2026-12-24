#!/usr/bin/env bash
# SessionStart hook.
#
# Surface where we are, what branch we're on, whether the generated context fragments
# have gone stale, whether the merge gate is on with no repo (it would refuse every merge), and what's open
# in the backlog — the things every cold session
# otherwise spends tool calls rediscovering.
#
# The backlog lives in GitHub Issues, not in the context log.
set -uo pipefail

cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
here="$(cd "$(dirname "$0")" && pwd)"; bin="$here/../bin"
# Every config value, config error, blocker text, the branch name and the last-done cell is shown through
# clean() (#12, #27): the strip class below (\p{C} = Cc Cf Cs Co Cn since #39, default-ignorables,
# U+2028/U+2029) goes first, then | becomes ¦ (a cell must not forge the "| branch:" segment), then a cut
# at 80 characters (500 for the config error) marked with …. One class, one place, every field.
# #43: the vertical-bar look-alikes in the class next to | (box drawing, fullwidth, dental click, ...) become
# ¦ too. Not exhaustive: plain visible text such as "l" or "I" is accepted (maintainer, #43).
# #51 adds bracket/brace/integral extension pieces, the mixed light/heavy box-drawing verticals, the dandas,
# the vertical dash forms, the fullwidth broken bar, musical barlines, and double and triple bars such as ‖ ║ ⦀
# (each shown as one ¦). The class has the u flag: \u{1D100} needs it.
export HARNESS_STRIP='[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029]'
clean_js='const clean = (s, max = 80) => { const c = [...s.replace(new RegExp(process.env.HARNESS_STRIP, "gu"), "")
  .replace(/[|\u01C0\u05C0\u2223\u23D0\u2502\u2503\u2506\u2507\u250A\u250B\u254E\u254F\u2575\u2577\u2579\u257B\u2758\u2759\u275A\uFF5C\uFFE8\u23B8\u23B9\u2F01\u239C\u239F\u23A2\u23A5\u23AA\u23AE\u0964\uFE31\uFE32\uFE33\uFFE4\u257D\u257F\u2016\u2225\u2551\u01C1\u0965\u2980\u{1D100}\u{1D101}]/gu,
    "\u00a6").trim()]; return c.length > max ? c.slice(0, max - 1).join("") + "\u2026" : c.join(""); };'
cfg=$("$bin/harness-config" sh name repo mergeGate.enabled trunk staleWatch contextSource contextDir backlog.blockerLabel minVersion banner.status.heading 2>&1)
case $? in
  0) eval "$cfg" ;;
  3) exit 0 ;;
  *) # The error quotes the repo's own keys and values: stripped, and cut at 500 (not 80: it names the file
     # to fix), so a hostile key can't fill the context (#27 security review).
     msg=$(node -e "$clean_js"' console.log(clean(process.argv[1], 500))' -- "$cfg" 2>/dev/null)
     echo "WARNING: ${msg:-harness-config: .claude/harness.json is invalid (run harness-config doctor)}"; exit 0 ;;
esac
src="$HC_contextSource"; index="$HC_contextDir/INDEX.md"

branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)  # refs allow bidi, zero-width and | (#27 review)
d_branch="" d_name="" d_min="" d_stale="" d_trunk="" d_src="" d_dir="" d_label=""
{ IFS= read -r -d '' d_name; IFS= read -r -d '' d_min; IFS= read -r -d '' d_stale; IFS= read -r -d '' d_trunk
  IFS= read -r -d '' d_src; IFS= read -r -d '' d_dir; IFS= read -r -d '' d_label
  IFS= read -r -d '' d_branch; } < <(node -e "$clean_js
  for (const v of process.argv.slice(1)) process.stdout.write(clean(v) + '\0');" -- "$HC_name" "$HC_minVersion" \
  "$HC_staleWatch" "$HC_trunk" "$src" "$HC_contextDir" "$HC_backlog_blockerLabel" \
  "$branch" 2>/dev/null)

# Last finished item (#8): the first cell of the last row of the table under the configured heading in
# the context log. Rows need not be numbered. No heading configured => say nothing rather than guess.
last=""
if [ -n "$HC_banner_status_heading" ] && [ -f "$src" ]; then
  last=$(HEADING="$HC_banner_status_heading" awk '
    /^#+ / { sub(/^#+ +/, ""); inside = ($0 == ENVIRON["HEADING"]); next }
    inside && /^\|/ && !/^\|[ :|-]+\|?[ ]*$/ { row = $0 }
    END { print row }' "$src" | node -e '
      // First cell, markdown-aware: \| is a literal pipe (shown as ¦ by clean()), a | inside a code span
      // (any backtick run closed by a run of the same length) does not end the cell. clean() (above) does the cut.
      // Capped: an unmatched backtick run rescans the rest, so a huge hostile row must not stall the hook.
      const s = require("fs").readFileSync(0, "utf8").trim().replace(/^\|/, "").slice(0, 4096);
      let out = "", i = 0;
      while (i < s.length && s[i] !== "|") {
        if (s[i] === "\\" && s[i + 1] === "|") { out += "|"; i += 2; continue; }
        if (s[i] !== "`") { out += s[i++]; continue; }
        let j = i; while (s[j] === "`") j++;
        const run = s.slice(i, j); let k = j, end = -1;
        while ((k = s.indexOf(run, k)) !== -1) {
          if (s[k + run.length] !== "`") { end = k + run.length; break; }
          while (s[k] === "`") k++;
        }
        if (end < 0) { out += run; i = j; continue; }
        out += s.slice(i, end).replace(/\\\|/g, "|"); i = end;
      }
      // clean() (above): HARNESS_STRIP before the cut (#12), and | shown as ¦ (#27).
      '"$clean_js"'
      console.log(clean(out));' 2>/dev/null)
  case "$last" in Phase|"") last="" ;; esac  # only the header row => nothing finished yet
fi
upstream=$(git status -sb 2>/dev/null | head -1 | grep -oE '\[(ahead|behind)[^]]*\]')

# Tripwire (plan advisor #3/#5): the project expects at least minVersion of this plugin.
if [ -n "$HC_minVersion" ]; then
  have=$(node -e 'console.log(require(process.argv[1]).version)' "$here/../.claude-plugin/plugin.json" 2>/dev/null)
  if ! node -e 'const [a,b]=process.argv.slice(1).map(v=>v.split(".").map(Number));for(let i=0;i<3;i++){if((a[i]||0)!==(b[i]||0))process.exit((a[i]||0)>(b[i]||0)?0:1)}' "${have:-0}" "$HC_minVersion"; then
    echo "HARNESS OUTDATED: plugin harness ${have:-unknown} < minVersion $d_min in .claude/harness.json. Run: claude plugin update harness@agent-harness"
  fi
fi

# A merge gate with no repo refuses every merge (merge-gate checks gh's repo against it): say so once.
if [ "$HC_mergeGate_enabled" = true ] && [ -z "$HC_repo" ]; then
  echo "WARNING: mergeGate.enabled is on but repo is empty: every merge will be refused until \`repo\` is set (owner/name) in .claude/harness.json"
fi

if [ -n "$last" ]; then
  echo "$d_name — last done: $last | branch: ${d_branch:-unknown} ${upstream}"
else
  echo "$d_name | branch: ${d_branch:-unknown} ${upstream}"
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
  echo "HARNESS STALE: $d_stale is behind origin/$d_trunk. Owner: git pull --ff-only"
fi
set +f

if [ -f "$src" ] && [ -f "$index" ]; then
  if [ "$src" -nt "$index" ]; then
    echo "WARNING: $d_src is newer than $d_dir/INDEX.md — fragments are STALE. Run: harness-gen-context"
  fi
elif [ -f "$src" ]; then
  echo "WARNING: $d_dir/ is missing. Run: harness-gen-context"
fi

# Backlog. Blockers first and always; the rest only as a count, so a long backlog
# can't crowd out the phase/branch lines above.
blockers=$(gh issue list --label "$HC_backlog_blockerLabel" --state open --limit 20 2>/dev/null)
if [ -n "$blockers" ]; then
  echo "OPEN BLOCKERS ($d_label):"
  # Titles are anyone's text: each tab-separated column through clean(), lines and tabs kept. gh rows are
  # number, state, title, labels, updated (#43): a row with more than 5 columns has tabs in its title, so the
  # extra columns are joined back into the title with a space. A tab in a label name is folded into the
  # title the same way: still one column, still cleaned. Rows of 5 columns or fewer are kept as they are.
  printf %s "$blockers" | node -e "$clean_js"'
    for (const l of require("fs").readFileSync(0, "utf8").split("\n")) {
      let c = l.split("\t");
      if (c.length > 5) c = [c[0], c[1], c.slice(2, -2).join(" "), ...c.slice(-2)];
      console.log(c.map((v) => clean(v)).join("\t"));
    }' 2>/dev/null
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
