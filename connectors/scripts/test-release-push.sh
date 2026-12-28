#!/bin/sh
# Release this tree, as a folder of another repository, to a main that others
# push to. origin is a folder on this machine.
set -eu
push_work=$(mktemp -d)
trap 'rm -rf "$push_work"' EXIT
push_source=$(pwd)
push_other=$push_work/other
push_runner=$push_work/runner
# shellcheck source=/dev/null
. scripts/release-names.env
push_tag=${RELEASE_TAG_PREFIX}0.2.0
export HOME="$push_work" GIT_CONFIG_NOSYSTEM=1
git config --global user.name test
git config --global user.email test@example.com
git config --global init.defaultBranch main

push_fail() {
    echo "Release push: $1" >&2
    cat "$push_work/err" >&2
    exit 1
}
push_same() { [ "$1" = "$2" ] || push_fail "expected '$2', found '$1'"; }
push_main() { git -C "$push_work/origin.git" "$@"; }
# Someone else changes a file on main; $moved is their commit.
push_change() {
    git -C "$push_other" pull --quiet origin main
    mkdir -p "$push_other/$(dirname "$1")"
    echo changed > "$push_other/$1"
    git -C "$push_other" add .
    git -C "$push_other" commit --quiet --message "Change $1"
    git -C "$push_other" push --quiet origin HEAD:main
    moved=$(git -C "$push_other" rev-parse HEAD)
}
# Each case starts from a tested commit with an entry to release.
push_start() {
    rm -rf "$push_work/origin.git" "$push_other" "$push_runner"
    git init --quiet --bare "$push_work/origin.git"
    git clone --quiet "$push_work/origin.git" "$push_other" 2> /dev/null
    mkdir -p "$push_other/connectors/scripts" "$push_other/connectors/examples/sample-client"
    cp "$push_source/scripts/release.py" "$push_source/scripts/release-names.env" \
        "$push_source/scripts/release-push.sh" "$push_other/connectors/scripts"
    echo TOOLKIT_VERSION=0.1.0 > "$push_other/connectors/examples/sample-client/toolkit.env"
    echo 0.1.0 > "$push_other/connectors/VERSION"
    printf '# Changelog\n\n## Unreleased\n\n- A change. Upgrade step: none.\n\n## 0.1.0\n' \
        > "$push_other/connectors/CHANGELOG.md"
    echo 9.9.9 > "$push_other/VERSION"
    git -C "$push_other" add .
    git -C "$push_other" commit --quiet --message Tested
    git -C "$push_other" push --quiet origin HEAD:main
    git clone --quiet "$push_work/origin.git" "$push_runner"
    tested=$(git -C "$push_runner" rev-parse HEAD)
}
# Prints what the script prints, as the workflow runs it.
push_release() {
    (cd "$push_runner/connectors" && sh scripts/release-push.sh "$tested" "$push_work/notes" \
        . ":/.github/workflows/$RELEASE_WORKFLOW") 2> "$push_work/err"
}

push_start
push_same "$(push_release)" 0.2.0
push_same "$(push_main rev-parse main^)" "$tested"
push_same "$(push_main rev-parse "$push_tag^{commit}")" "$(push_main rev-parse main)"
push_same "$(push_main show main:connectors/VERSION)" 0.2.0
push_same "$(push_main show main:VERSION)" 9.9.9
push_same "$(push_main log -1 --format=%s main)" 'Release Dipper Connectors v0.2.0'
push_same "$(push_main log -1 --format=%b main)" '[skip ci]'
push_same "$(push_main for-each-ref "refs/tags/$push_tag" --format='%(contents)')" \
    "$(printf 'Dipper Connectors 0.2.0\n\n'; cat "$push_work/notes")"
# Running it again after the release landed changes nothing.
released=$(push_main rev-parse main)
push_same "$(push_release)" ''
push_same "$(push_main rev-parse main)" "$released"

# A change outside this tree goes under the release commit.
push_start
push_change packages/core/index.ts
push_same "$(push_release)" 0.2.0
push_same "$(push_main rev-parse main^)" "$moved"
push_same "$(push_main show main:packages/core/index.ts)" changed

# A change to this tree or to its workflow leaves the release to the next run.
for changed in connectors/README.md ".github/workflows/$RELEASE_WORKFLOW"; do
    push_start
    push_change "$changed"
    push_same "$(push_release)" ''
    grep -q "$changed" "$push_work/err" || push_fail "did not name $changed"
    push_same "$(push_main rev-parse main)" "$moved"
    push_same "$(push_main tag)" ''
done

# A pre-push hook runs after the fetch, so what it pushes to main gets there
# first, as many times as $1 says.
push_moves() {
    cat > "$push_runner/.git/hooks/pre-push" <<HOOK
#!/bin/sh
count=\$(cat "$push_work/count" 2> /dev/null || echo 0)
[ "\$count" -lt $1 ] || exit 0
echo \$((count + 1)) > "$push_work/count"
cd "$push_other"
unset GIT_DIR GIT_INDEX_FILE
git pull --quiet origin main
echo "\$count" > VERSION
git commit --quiet --all --message "Outer \$count"
git push --quiet origin HEAD:main
HOOK
    chmod +x "$push_runner/.git/hooks/pre-push"
    rm -f "$push_work/count"
}
push_start
push_moves 2
push_same "$(push_release)" 0.2.0
push_same "$(push_main log --format=%s main)" "$(printf 'Release Dipper Connectors v0.2.0\nOuter 1\nOuter 0\nTested')"
push_same "$(push_main rev-parse "$push_tag^{commit}")" "$(push_main rev-parse main)"

# It fails without a tag when every push is refused, or for an unknown commit.
push_start
push_moves 99
if push_release > "$push_work/out"; then push_fail 'passed with every push refused'; fi
[ ! -s "$push_work/out" ] || push_fail 'printed a version it did not release'
push_same "$(push_main tag)" ''
push_start
tested=0000000000000000000000000000000000000000
if push_release > "$push_work/out"; then push_fail 'passed for an unknown commit'; fi
push_same "$(push_main tag)" ''
echo 'A release goes on main as it is, unless this tree changed there.'
