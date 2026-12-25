#!/usr/bin/env bash
# PreToolUse(Bash) hook: block `gh pr merge` until the pipeline's review stages have posted
# their marker comments on the PR. Every PR needs `<!-- <markerPrefix>:<stage> -->` for each of
# `mergeGate.stages` (default code-review, security, qa, ops) (D1), plus
# `<!-- <markerPrefix>:advisor <sha> -->` (optionally `--> skipped: <why>`) whose sha is a 7+ char
# prefix of the PR head (D2). On a PR touching the risk-path list (config `riskPaths`), a security
# marker with the line `mergeGate.naLine` and a skipped advisor marker do not count.
# The orchestrator posts these (see the task skill); only OWNER/MEMBER/COLLABORATOR comments count. Only gates the agent —
# a human merging in the GitHub UI is unaffected. Fails CLOSED if the PR, its files, the risk-path list
# or the repo gh resolves can't be read or don't match, or if harness-is-risk-path exits other than 0
# or 1; a PR with no files counts as risk-path.
# Config (.claude/harness.json via bin/harness-config): absent => off (exit 0); invalid => block any
# command mentioning `merge` (as with no python3); `mergeGate.enabled` false => off.
set -uo pipefail
# Find a `gh pr merge` invocation, failing CLOSED: no quote parsing, so the words anywhere in the
# command count (an `echo "… gh pr merge …"` is gated too). The one exception is the body of a
# heredoc that is data, not code: a real unquoted `<<WORD` opener on a line that does not feed a
# shell and has no `$((`. Fed to a shell = `bash`/`sh`/`zsh`/`eval` as a word anywhere on the line
# (`cd x && bash <<`, `… | bash`), a line ending in `|`, or, in command position (CP below: line
# start, after `;`/`&&`/`||`/`|`/`(`/`{`/`!`/then/do/else, a wrapper, or VAR=x), `dash`/`ksh`/
# `mksh`/`ash`/`csh`/`tcsh`/`fish`/`rbash`/`source`/`.` (optionally quoted) or `$…`/`` `…` ``. So `$SHELL <<` feeds a shell while
# `cat > "$F" <<`, `cat > docs/source/x <<` and `git add . && … <<` stay data. The delimiter is a
# whole word (`<<E-OF` is not `E`). An opener inside quotes (`-m "$(cat <<EOF`) is never
# stripped. If in doubt, nothing is stripped.
# Prints "MERGE <n>" or "BAD <why>". Refused: no PR number, -R/GH_REPO, and anything that is not a bare
# `[/abs/path/]gh pr merge <N> [flags]` command (a prefix such as cd/env/VAR=, a second command, pipe or
# redirect). Then the repo gh resolves in the shell's cwd (`gh repo view`) must equal the configured repo,
# and only OWNER/MEMBER/COLLABORATOR comments count as markers.
# Also caught: a path-prefixed gh (/opt/homebrew/bin/gh), backslash-newline continuations, quoted
# subcommand tokens (gh pr "merge"), and `gh api` merges (pulls/<n>/merge, mergePullRequest).
# ponytail: guards against a forgotten stage and casual retargeting, not a determined local evader — indirection such as
# CMD="gh pr merge N"; $CMD (or g=gh; $g pr merge) is not detected. Nor (#1097): `( cat <<EOF … )
# | bash` (the pipe is on a later line), a `<<EOF` opener inside a multi-line quoted string (quote
# state is per line), `gh api graphql -F query=@file` / `--input file` (the mutation is in the
# file), and a wrapper with a non-flag argument before the shell (`sudo -u root dash <<EOF`).
# Interpreters are not gated (`python3 -`/`node`/`perl`/`ruby` heredocs; gating them would block
# the harness's own python data scripts), nor write-then-run (`cat > f <<EOF … EOF` then `bash f`).
# Nor a shell word hidden from command position by a redirect first (`<<EOF dash`), a case arm
# (`case x in *) dash <<EOF`), or an unlisted wrapper (`busybox ash`, `watch dash`).
# Accepted false block: a quoted hyphenated/dotted delimiter (`<<'EOF-1'`) is never stripped.
# Add shlex-level expansion only if that ever matters.
raw=$(cat 2>/dev/null || true)
here="$(cd "$(dirname "$0")" && pwd)"; bin="$here/../bin"
cfg=$("$bin/harness-config" sh markerPrefix mergeGate.enabled mergeGate.stages mergeGate.naLine riskPaths repo 2>&1)
case $? in
  0) eval "$cfg" ;;
  3) exit 0 ;;
  *) printf '%s' "$raw" | grep -q merge || exit 0
     echo "BLOCKED by merge-gate: harness config unreadable — fails closed. $cfg" >&2
     exit 2 ;;
esac
[ "$HC_mergeGate_enabled" = true ] || exit 0
# No python3 (or a parser crash below): block any command whose raw JSON mentions `merge`. A plain
# substring, since JSON escapes (`\nmerge`) defeat a word match.
if ! command -v python3 >/dev/null 2>&1; then
  printf '%s' "$raw" | grep -q merge || exit 0
  echo "BLOCKED by merge-gate: python3 not found — fails closed." >&2
  exit 2
fi
hit=$(printf '%s' "$raw" | REPO="$HC_repo" python3 -I -c '
import sys, json, re, os, shlex
try: cmd = json.load(sys.stdin).get("tool_input", {}).get("command", "")
except Exception: sys.exit(0)
if not isinstance(cmd, str): sys.exit(0)
cmd = re.sub(r"\\\n", " ", cmd)  # join backslash-newline continuations

def in_quotes(prefix):
    q = None; i = 0
    while i < len(prefix):
        c = prefix[i]
        if q is None and c == "\\": i += 2; continue
        if q == "\"" and c == "\\": i += 2; continue
        if q is None and c in "\x27\"": q = c
        elif c == q: q = None
        i += 1
    return q is not None

# Command position: line start, after a separator or `!`, a control word, a wrapper (and its flag or
# numeric args), or a VAR=x assignment.
CP = r"(?:^|[;&|({!]|\b(?:then|do|else|env|exec|command|nohup|time|sudo|timeout|nice|xargs)\s+(?:[-\d]\S*\s+)*|(?:^|\s)\w+=\S*\s)\s*"
out, lines, i = [], cmd.split("\n"), 0
while i < len(lines):
    ln = lines[i]; out.append(ln); i += 1
    m = re.search(r"(?<![<$])<<-?[ \t]*([\x27\"]?)(\w+)\1(?=\s|$|[;|&)>])", ln)
    if not m or "$((" in ln or in_quotes(ln[:m.start()]): continue
    if re.search(r"(^|[\s;&|(/])[\x27\"]?(bash|sh|zsh|eval)\b", ln): continue  # fed to a shell (before `<<` or `| bash` after)
    if ln.rstrip().endswith("|"): continue  # the pipe continues past the body
    if re.search(CP + r"[\x27\"]?(?:(?:\S*/)?(?:dash|ksh|mksh|ash|csh|tcsh|fish|rbash|source)(?![\w.-])|\.(?=[\x27\"]?\s)|\$|`)", ln): continue  # other shells, source, `.`, $SHELL, `cmd` in command position
    end = next((j for j in range(i, len(lines)) if lines[j].strip() == m.group(2)), None)
    if end is None: continue  # no terminator: keep everything (fail closed)
    i = end  # the terminator line itself is kept

text = "\n".join(out)
Q = "[\x27\"]?"
GH = r"(?:^|[^\w.-])(?:\S*/)?" + Q + "gh" + Q + r"\s+" + Q
END = Q + r"(?![\w-])"
RF = r"((?:-R\s*|--repo(?:=|\s+))\S+\s+" + Q + ")?"  # a -R/--repo before `pr`/`api` or the pr subcommand
for a in re.finditer(GH + RF + "api" + END, text):
    if re.search(r"pulls/\d+/merge(?![\w-])|mergePullRequest", text[a.end():]):
        print("BAD gh api merge: use gh pr merge <n>"); sys.exit(0)
hits = list(re.finditer(GH + RF + "pr" + Q + r"\s+" + Q + RF + "merge" + END, text))
if not hits: sys.exit(0)
if len(hits) > 1: print("BAD one gh pr merge per command"); sys.exit(0)
if hits[0].group(1) or hits[0].group(2): print("BAD -R/--repo"); sys.exit(0)
# GH_REPO/GH_HOST/GH_CONFIG_DIR retarget gh the same way -R does (security review): the gate would
# read the local repo PR while the merge lands elsewhere. Fail closed: the name anywhere in a merging
# command (quoted, via env, or exported earlier in it) is refused.
if re.search(r"GH_(?:REPO|HOST|CONFIG_DIR)", text): print("BAD GH_REPO/GH_HOST/GH_CONFIG_DIR"); sys.exit(0)
# A directory or git-dir change (`cd`, `GIT_DIR=`, `env -C`, `bash -c "cd …"`) cannot ride along: the merge must be
# its own command (the `alone` check below), so any prefix or second command is refused there.
toks = re.split(r"[;&|\n]", text[hits[0].end():], 1)[0].split()
sel = None
for t in toks:
    if t in ("-R", "--repo") or t.startswith("--repo=") or (t.startswith("-R") and not t.startswith("--")):
        print("BAD -R/--repo"); sys.exit(0)
    if sel is None and not t.startswith("-"): sel = t
# The current-branch form is refused: which PR it merges depends on the checkout, not on the command.
if sel is None: print("BAD no PR number (current-branch form)"); sys.exit(0)
sel = sel.rstrip("\x27\")}")  # closing an enclosing bash -c "…" / ( … ) / { …; }
repo = os.environ.get("REPO", "").lower()
u = re.fullmatch(r"https://github\.com/([^/]+/[^/]+)/pull/(\d+)/?", sel)
# A merge runs alone: `[/abs/path/]gh pr merge <N> [flags]` and nothing else (security review 2026-12-19).
# Any wrapper, assignment or second command could move the merge to another repo or config than the
# one this gate reads; listing those one by one never ends, so the whole line must be the merge.
# shlex keeps quoted flag values (`--subject "fix(x): y (#5)"`) whole and splits `;`/`&&`/`|`/`(` into tokens.
try:
    lx = shlex.shlex(text.strip(), posix=True, punctuation_chars=True); lx.whitespace_split = True
    lx.commenters = ""  # a mid-word `#` is literal in bash; as a comment it would hide `; cmd`
    tk = list(lx)
except ValueError: tk = []
alone = ("\n" not in text.strip() and len(tk) >= 4 and re.fullmatch(r"(?:/[\w./-]*/)?gh", tk[0])
         and tk[1:3] == ["pr", "merge"] and not any(re.fullmatch(r"[;&|()<>]+", t) for t in tk))
# On the unquoted tokens: any -R/--repo spelling (`-sR`, "--repo", --repo=) retargets the merge, and
# `$(…)`/backticks in a flag value run before gh does.
if alone and any(t in ("--repo", "-R") or t.startswith("--repo=") or re.fullmatch(r"-[A-Za-z]*R.*", t) for t in tk[3:]):
    print("BAD -R/--repo"); sys.exit(0)
# Bash expands what shlex sees as plain text: braces ({-R,o/x}), $VAR/$'…'/$(…), globs, ~ and backticks.
# Nor may any backslash. Outside single quotes none of these may appear in a merge (inside double quotes `$` and backticks still
# expand). Single-quoted values are literal and pass.
def expands(t):
    q = None
    if "\\" in t: return True  # a backslash shifts quoting (\x27 outside quotes is literal): refuse, never model it
    for c in t:
        if q == "\x27":
            if c == "\x27": q = None
            continue
        if c in "`$": return True
        if q is None:
            if c in "\x27\"": q = c
            elif c in "{}*?[]~": return True
        elif c == "\"": q = None
    return False
if alone and expands(text):
    print("BAD shell expansion in a merge ({ } $ ` * ? [ ] ~ outside single quotes; use --body-file)"); sys.exit(0)
if (re.fullmatch(r"\d+", sel) or u) and not alone:
    print("BAD the merge must be its own command: gh pr merge <N> [flags], with no prefix (cd, env, VAR=), no other command, pipe or redirect"); sys.exit(0)
if re.fullmatch(r"\d+", sel): print("MERGE", sel)
elif u and repo and u.group(1).lower() == repo: print("MERGE", u.group(2))
elif re.search(r"[^\w./:#-]", sel): print("TEXT " + (re.sub(r"[^\w./:#-]", "", sel)[:40] or "?"))  # backtick/quote in it: text (#13)
else: print("BAD selector " + sel)
' 2>/dev/null) || hit="BAD merge-gate parser failed"
# A parser crash only blocks a command that mentions a merge.
case "$hit" in
  "BAD merge-gate parser failed") printf '%s' "$raw" | grep -q merge || exit 0 ;;
esac

[ -n "$hit" ] || exit 0

block() { echo "BLOCKED by merge-gate: $1" >&2; exit 2; }

case "$hit" in
  TEXT*) block "this looks like text mentioning a merge (its argument \"${hit#TEXT }\" carries quote or backtick characters, so it is not a PR number). If it is text, put it in a file first (the Write tool, then gh … --body-file f or git commit -F f). If it is a merge, use a PR number for this repo: \`gh pr merge <N>\`, unquoted, one per command." ;;
  BAD*) block "${hit#BAD } — merge-gate: use a PR number for this repo (\`gh pr merge <N>\`, one per command). If this is text, not a merge, put it in a file: git commit -F / gh … --body-file." ;;
esac
sel=${hit#MERGE}; sel=${sel# }

# gh merges in the shell's cwd (the payload `cwd`, which an earlier `cd` may have moved): read the PR there.
pcwd=$(printf '%s' "$raw" | python3 -I -c 'import sys,json; print(json.load(sys.stdin).get("cwd") or "")' 2>/dev/null)
# Policy (risk list, docs-only carry) stays the project's: pin it before moving into the shell's cwd.
export CLAUDE_PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
if [ -n "$pcwd" ]; then cd "$pcwd" 2>/dev/null || block "cannot enter the shell's cwd ($pcwd) — merge-gate fails closed."; fi
# Ask gh which repo it will merge in (it may differ from git origin: `gh repo set-default`, several
# remotes). It must be the configured repo, or the gate would read another repo's PR. No configured
# repo (no `repo` key, no origin): fail closed.
[ -n "$HC_repo" ] || block "no repo configured (.claude/harness.json \`repo\` or a GitHub git origin) — merge-gate fails closed."
gh_repo=$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null)
if [ "$(printf %s "$gh_repo" | tr A-Z a-z)" != "$(printf %s "$HC_repo" | tr A-Z a-z)" ]; then
  block "gh would merge in ${gh_repo:-an unknown repo (is gh authenticated and online? gh auth status)} (from ${pcwd:-the current directory}), not $HC_repo — merge-gate fails closed. cd back to the project (and check gh repo set-default), then gh pr merge <N>."
fi

json=$(gh pr view "$sel" --json number,comments,headRefOid 2>/dev/null) \
  || block "could not read PR $sel — merge-gate fails closed. If this is text, not a merge, put it in a file: git commit -F / gh … --body-file."

num=$(printf '%s' "$json" | python3 -I -c 'import sys,json; print(json.load(sys.stdin)["number"])') \
  || block "could not parse the PR JSON — merge-gate fails closed."
head=$(printf '%s' "$json" | python3 -I -c 'import sys,json; print(json.load(sys.stdin).get("headRefOid") or "")')
# `gh pr view --json files` is capped at 100 entries (GraphQL connection); the REST list paginates.
files=$(gh api --paginate "repos/{owner}/{repo}/pulls/$num/files" --jq '.[].filename' 2>/dev/null) \
  || block "could not list PR #$num's files — merge-gate fails closed."

if [ -z "$files" ]; then
  money="(no files)"; money_rc=0
else
  oldifs=$IFS; IFS=$'\n'; set -f
  # shellcheck disable=SC2086
  money=$(bash "$bin/harness-is-risk-path" $files); money_rc=$?
  set +f; IFS=$oldifs
fi
# 0 = risk, 1 = no risk; anything else (2: unreadable list or failed self-check; 126/127: bash could
# not run it; 128+N: killed) must not read as "no risk" (#74).
case "$money_rc" in
  0|1) ;;
  *) block "harness-is-risk-path failed (exit $money_rc): its risk-path list ($HC_riskPaths) is unreadable, its self-check failed, or it could not run — merge-gate fails closed." ;;
esac

# One python pass per comment body: a marker counts only in its own comment, and the security
# n/a skip is a whole-line match (not a bare `n/a` substring).
missing=$(printf '%s' "$json" | MONEY_RC="$money_rc" PR_HEAD="$head" MP="$HC_markerPrefix" \
  STAGES="$HC_mergeGate_stages" NA="$HC_mergeGate_naLine" python3 -I -c '
import sys, json, os, re
# Markers count only from people with write access (security review 2026-12-19): on a public repo
# anyone can comment, so a marker from a NONE/CONTRIBUTOR author is ignored.
TRUSTED = ("OWNER", "MEMBER", "COLLABORATOR")
bodies = [c.get("body") or "" for c in json.load(sys.stdin).get("comments", []) if c.get("authorAssociation") in TRUSTED]
money, head = os.environ["MONEY_RC"] == "0", os.environ["PR_HEAD"].lower()
NA, MP = os.environ["NA"], os.environ["MP"]
out = []
for s in os.environ["STAGES"].split():
    ok = [b for b in bodies if "<!-- %s:%s -->" % (MP, s) in b]
    if s == "security" and money:
        ok = [b for b in ok if not any(l.strip() == NA for l in b.splitlines())]
    if not ok: out.append(s)
# On a risk-path PR the advisor must have run: a `--> skipped: <why>` marker does not count
# (`skipped:`/`Advisor skipped:`, any case, on the same line or after blank lines right below the
# marker). The marker must start a line: a comment quoting it mid-text is not a marker.
shas = [h.lower() for b in bodies for h, sk in re.findall(r"^<!-- " + re.escape(MP) + r":advisor ([0-9a-f]{7,40}) -->(\s*(?:advisor\s+)?skipped:)?", b, re.I | re.M) if not (money and sk)]
if not (head and any(head.startswith(h) for h in shas)): out.append("advisor")
print(" ".join(out))
# Line 2: the advisor shas that would count, for the docs-only carry below (#15).
print(" ".join(shas))
') || block "could not parse PR #$num's comments — merge-gate fails closed."

cands=$(printf '%s\n' "$missing" | sed -n 2p)
missing=$(printf '%s\n' "$missing" | sed -n 1p)
# Docs-only carry (#15): an advisor marker on an earlier commit X still counts when every commit X..head
# touches only docs paths (harness-docs-only: config docsPaths, never the risk list, .claude/**, git hooks
# or vendored tools). Any error there (unknown sha, unreadable list) means no carry: fail closed.
# ponytail: docsPaths and the risk list are read from the working tree, not from the commits being
# judged, so an uncommitted config edit widens the carry. Same class as an uncommitted
# mergeGate.enabled:false (this gate stops a forgotten stage, not evasion); a real fix reads config with
# `git show <base>:.claude/harness.json`.
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
carried=""
case " $missing " in
  *" advisor "*)
    for c in $cands; do
      if (cd "$root" && CLAUDE_PROJECT_DIR="$root" "$here/../bin/harness-docs-only" "$c" "$head" >/dev/null 2>&1); then
        carried="$c"
        missing=$(printf '%s' " $missing " | sed 's/ advisor / /; s/^ *//; s/ *$//')
        break
      fi
    done ;;
esac

if [ -n "$missing" ]; then
  msg="PR #$num is missing stage comment(s): $missing."
  case " $missing " in
    *" advisor "*) msg="$msg Advisor: re-run checkpoint 3 on $head and post <!-- $HC_markerPrefix:advisor <sha> --> (or '<!-- $HC_markerPrefix:advisor <sha> --> skipped: <why>', which does not count on a risk-path PR)." ;;
  esac
  [ "$money_rc" = 0 ] && msg="$msg Risk-path files: $(echo $money | tr '\n' ' ')(a security marker with '$HC_mergeGate_naLine' does not count)."
  block "$msg Run the missing stage(s) and post their summary with the marker, then retry. If this is text, not a merge, put it in a file: git commit -F / gh … --body-file."
fi
# Allowed (#12): say so, or a passing gate looks the same as an absent one. additionalContext reaches
# Claude, systemMessage the user. No permissionDecision: the normal permission flow still applies.
NUM="$num" HEAD7="${head:0:7}" STAGES="$HC_mergeGate_stages advisor" CARRIED="${carried:0:7}" python3 -I -c '
import json, os
line = "merge-gate: ok on #%s @ %s (%s)" % (os.environ["NUM"], os.environ["HEAD7"], ", ".join(os.environ["STAGES"].split()))
if os.environ.get("CARRIED"): line += "; advisor carried from %s (docs-only since)" % os.environ["CARRIED"]
print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": line}, "systemMessage": line}))
' 2>/dev/null || true
exit 0
