#!/bin/sh
# Cut a stable release and put it on main, for the release workflow:
#   release-push.sh TESTED_COMMIT NOTES_FILE PATH...
# Prints the version, or nothing when this run has nothing to release.
#
# main can move while the checks run. They still hold when none of the paths
# changed since the tested commit, so the release commit goes on main as it is
# now. Otherwise the next stable run releases the changes together.
set -eu
tested=$1
notes=$2
shift 2
cd "$(dirname -- "$0")/.."
# shellcheck source=/dev/null
. scripts/release-names.env

for _ in 1 2 3 4 5; do
    git fetch --quiet --no-tags origin main
    changed=$(git diff --name-only "$tested" FETCH_HEAD -- "$@")
    if [ -n "$changed" ]; then
        echo "main is past $tested: wait for the next stable run, or this release has landed. Changed:" >&2
        echo "$changed" >&2
        exit 0
    fi
    git checkout --quiet --detach FETCH_HEAD
    version=$(python3 scripts/release.py --cut "$notes")
    tag=$RELEASE_TAG_PREFIX$version
    # The deploy key's push would start the workflows on main again.
    git commit --quiet --all --message "Release Dipper Connectors v$version" --message "[skip ci]"
    { printf 'Dipper Connectors %s\n\n' "$version"; cat "$notes"; } |
        git tag --annotate --cleanup=verbatim "$tag" --file -
    if git push --quiet --atomic origin HEAD:refs/heads/main "$tag"; then
        echo "$version"
        exit 0
    fi
    git tag --delete "$tag" >&2
done
echo "Every push of $tag was refused." >&2
exit 1
