#!/usr/bin/env bash
# Cuts a stable release and puts it on main, for dipper.yml:
#   scripts/release-push.sh <tested commit> <notes file> <path>...
# Prints the version, or nothing when this run has nothing to release.
#
# main can move while the checks run. They still hold when none of the paths changed since the
# tested commit, so the release commit goes on main as it is now. Otherwise the next stable run
# releases the changes together.
set -euo pipefail
tested=$1
notes=$2
shift 2

for _ in 1 2 3 4 5; do
  git fetch --quiet --no-tags origin main
  changed=$(git diff --name-only "$tested" FETCH_HEAD -- "$@")
  if [[ -n $changed ]]; then
    echo "main is past $tested: wait for the next stable run, or this release has landed. Changed:" >&2
    echo "$changed" >&2
    exit 0
  fi
  git checkout --quiet --detach FETCH_HEAD
  version=$(node scripts/release.ts --cut "$notes")
  # The deploy key's push would start the workflows on main again.
  git commit --quiet --all --message "Release v$version" --message "[skip ci]"
  { printf 'Dipper %s\n\n' "$version"; cat "$notes"; } | git tag --annotate --cleanup=verbatim "v$version" --file -
  if git push --quiet --atomic origin HEAD:refs/heads/main "v$version"; then
    echo "$version"
    exit 0
  fi
  git tag --delete "v$version" >&2
done
echo "Every push of v$version was refused." >&2
exit 1
