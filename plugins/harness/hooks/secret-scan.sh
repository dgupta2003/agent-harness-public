#!/usr/bin/env bash
# UserPromptSubmit hook: warn (never block) when the prompt appears to contain a
# live secret. Belt-and-suspenders next to the deny-read on .env*. Prints a masked
# warning to stdout (injected as turn context) so the model + user both see it; the
# user can re-send scrubbed. Fail-open: any error exits 0. Harness off => silent.
set -uo pipefail
input=$(cat 2>/dev/null || true)
prompt=$(printf '%s' "$input" | python3 -c 'import sys,json
try: print(json.load(sys.stdin).get("prompt",""))
except Exception: pass' 2>/dev/null || true)
[ -z "$prompt" ] && exit 0

# Targeted patterns — chosen to avoid false positives on ordinary prose/code.
#   rzp_live_… / rzp_test_…   payment-gateway key ids
#   AIza…                     Google API key
#   sk-…                      OpenAI / Anthropic-style keys
#   sk_live_… / rk_live_…     Stripe live secret / restricted keys
#                             no left boundary on purpose: escaped/encoded prefixes (\n, %3D) must
#                             still match; words like disk_live_… may warn
#   AccountKey=<80+ base64>   Azure storage account key (alone or in a DefaultEndpointsProtocol=… string)
#   "type": "service_account" GCP service-account JSON, and its "private_key_id": "<40 hex>"
#   gh[posr]_…                GitHub tokens
#   AKIA…                     AWS access key id
#   xox[baprs]-…              Slack tokens
#   -----BEGIN … PRIVATE KEY  PEM blocks (e.g. a service-account private key)
#   eyJ….eyJ….               a JWT (three base64url segments)
hit=$(printf '%s' "$prompt" | grep -oiE \
  'rzp_(live|test)_[a-z0-9]{10,}|AIza[0-9A-Za-z_-]{30,}|sk-[a-z0-9_-]{20,}|(sk|rk)_live_[0-9a-z]{20,}|AccountKey=[a-z0-9+/]{80,}={0,2}|"type"[[:space:]]*:[[:space:]]*"service_account"|"private_key_id"[[:space:]]*:[[:space:]]*"[0-9a-f]{40}"|gh[posr]_[a-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[a-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}' \
  2>/dev/null | head -1 || true)

if [ -n "$hit" ]; then
  # Off => silent. Invalid config still warns: a pasted secret matters more than the config.
  "$(cd "$(dirname "$0")" && pwd)/../bin/harness-config" sh prefix >/dev/null 2>&1
  [ $? = 3 ] && exit 0
  # Show only a masked prefix — never echo the full secret back.
  masked=$(printf '%s' "$hit" | cut -c1-10)
  cat <<EOF
[secret-scan] ⚠️  Your message looks like it contains a secret (starts \`${masked}…\`).
Do NOT paste live keys/tokens here. If it's real, rotate it. Secrets belong in a secret
manager / server-only env, referenced by name, never in a prompt or a committed file.
This is a non-blocking warning.
EOF
fi
exit 0
