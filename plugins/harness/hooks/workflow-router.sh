#!/usr/bin/env bash
# UserPromptSubmit hook: nudge feature/fix prompts toward the gated pipeline so
# the batched workflow + Stage 1.5 review loop-back happen by default, without the
# user having to name /harness:task or /harness:batch-reassess. Pure reminder — never blocks.
# Reads the hook JSON on stdin (.prompt); prints a reminder to stdout, which the
# harness injects as context for the turn.
set -euo pipefail
input=$(cat 2>/dev/null || true)
prompt=$(printf '%s' "$input" | python3 -c 'import sys,json
try: print(json.load(sys.stdin).get("prompt",""))
except Exception: pass' 2>/dev/null || true)
[ -z "$prompt" ] && exit 0

low=$(printf '%s' "$prompt" | tr '[:upper:]' '[:lower:]')
words=$(printf '%s' "$prompt" | wc -w | tr -d ' ')

# Skip harness/background turns (task-notifications, system reminders) — those
# aren't real feature/fix requests and shouldn't trigger the nudge.
case "$low" in
  *task-notification*|*"system notification"*|*"<system-reminder"*|*"automated background-task"*) exit 0 ;;
  # A command the user ran themselves (`!cmd` in the app) arrives as its echo: not a request to us.
  *"<bash-input>"*|*"<bash-stdout>"*) exit 0 ;;
  # A subagent's report, relayed into the session: not the user asking for work.
  *"<agent-message"*|*"subagent hand-back"*) exit 0 ;;
esac

# Design / UI work (questions included: "how should this screen look" is exactly when to benchmark).
# Suggest benchmark-first and the measured screen pass. Off or invalid => silent here (the feature
# nudge below warns on an invalid config).
if [ "${words:-0}" -ge 4 ] && printf '%s' "$low" | grep -Eq '\b(design|redesign|screens?|pages?|ui|ux|layout|components?|styles?|css|dashboards?|forms?|flows?|onboarding|mockups?|wireframes?|navigation|modal|responsive)\b'; then
  here="$(cd "$(dirname "$0")" && pwd)"
  rc=0; "$here/../bin/harness-config" get prefix >/dev/null 2>&1 || rc=$?
  if [ "$rc" -eq 0 ]; then
    cat <<'EOF'
[workflow-router] Design/UI work — benchmark first, then score the screens:
- /harness:benchmark: how established products and standards do this (references in
  .claude/rules/benchmark.md); cite them next to each recommendation; the spec carries `## Benchmark`.
- /harness:visual-pass on every changed screen: measured at the configured widths (overflow, tap
  targets, text size, contrast), pasted as evidence — never "looks fine".
EOF
  fi
fi

# Skip questions / explanations / tiny prompts — cut the noise.
case "$low" in
  what*|why*|how*|is\ *|are\ *|does\ *|do\ *|can\ you\ explain*|explain\ *|show\ me*|"where "*|"who "*|"which "*) exit 0 ;;
esac
[ "${words:-0}" -lt 4 ] && exit 0

# Feature / fix / change intent verbs.
if printf '%s' "$low" | grep -Eq '\b(add|build|implement|create|introduce|fix|bug|feature|refactor|redesign|migrate|rework|split|wire|support|remove|delete|change|update)\b'; then
  # Config read only when there is something to say: off => silent; invalid => warn instead.
  here="$(cd "$(dirname "$0")" && pwd)"
  rc=0; cfg=$("$here/../bin/harness-config" sh riskPaths 2>&1) || rc=$?
  case $rc in
    0) eval "$cfg" ;;
    3) exit 0 ;;
    *) echo "[workflow-router] WARNING: $cfg"; exit 0 ;;
  esac
  cat <<EOF
[workflow-router] Looks like feature/fix work — default flow (no need to be told):
1) /harness:batch-reassess (triage new issues into a batch + tracker, regression-scan the last merge),
2) /harness:task <feature/branch> <issues-or-description>.
The pipeline's Stage 1.5 opens the PR and runs /harness:code-review, looping any real finding back to
harness:developer before advancing — don't skip it. Every PR needs the stage markers + the
head-sha advisor marker before merge-gate lets \`gh pr merge\` through; risk paths
(\`$HC_riskPaths\`, check with \`harness-is-risk-path <files>\`) also need a
real security review. Ignore this for pure questions or work already inside a running pipeline.
EOF
fi
exit 0
