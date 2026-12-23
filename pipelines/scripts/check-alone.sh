#!/bin/sh
# Run the host checks on a copy of this tree in an empty repository of its own.
# Nothing here may read outside this folder (ADR 0097), and what does so fails.
set -eu
cd "$(dirname -- "$0")/.."
alone=$(mktemp -d)
trap 'rm -rf "$alone"' EXIT
git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - |
    tar -xf - -C "$alone"
cd "$alone"
git init --quiet
git add --all
git -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false \
    commit --quiet --message 'This tree alone'
# With no base, every Markdown link is checked.
python3 scripts/ci_docs.py > /dev/null
# No change since the base, so only the checks before any package run.
HEAVY_CHECKS_QUEUED=1 ./scripts/platform ci check --base HEAD
sh scripts/validate-scripts.sh
echo 'The host checks pass on this tree alone.'
