#!/usr/bin/env bash
# Read only the organization's billing-minute total, using an isolated CLI home.
set -euo pipefail

token=${BLACKSMITH_USAGE_TOKEN:-}
unset BLACKSMITH_USAGE_TOKEN
if [[ -z "$token" || "$token" == UNCONFIGURED ]]; then
  echo '::notice::Blacksmith billing token is not configured.'
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cli="$tmp/blacksmith"
curl --fail --silent --show-error --proto '=https' --max-time 25 \
  'https://clireleases.blacksmith.sh/cli/v0.7.30/linux/amd64/blacksmith' --output "$cli"
printf '%s  %s\n' '52981a95537c040c7b352fb242381097cc0a33fdcf307eb928a758594c7feb0d' "$cli" | sha256sum --check --status
chmod 700 "$cli"
export HOME="$tmp" BLACKSMITH_DISABLE_AUTO_UPDATE=1

if ! printf '%s\n' "$token" | timeout 20s "$cli" auth login --api-token - --non-interactive --organization ask-dipper >/dev/null 2>&1; then
  echo '::warning::Blacksmith billing authentication failed.'
  exit 0
fi
unset token
now=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
if ! used=$(timeout 20s "$cli" usage --org ask-dipper --start-time "${now:0:7}-01T00:00:00Z" --end-time "$now" --format json 2>/dev/null |
  jq -er '.summary.billing_minutes | select(type == "number" and . >= 0)' 2>/dev/null); then
  echo '::warning::Blacksmith billing usage is unavailable.'
  exit 0
fi
printf 'used=%s\n' "$used" >> "$GITHUB_OUTPUT"
