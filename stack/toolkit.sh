#!/usr/bin/env bash
# Sourced by restart.sh. A client pins the Pipelines toolkit it runs in toolkit.env, and the images
# of that version name the commit they were built from. These functions find that commit in this
# repo, take the files the client runs with from its pipelines/ folder, and check the client's
# warehouse against them. They read only what Pipelines publishes. Each one that can't says why.

# The commit of this repo that holds a pinned toolkit, given the commit its images name.
# toolkit_commit <repo> <version, or nightly> <commit the images name>
toolkit_commit() {
  local repo=$1 version=$2 revision=$3 tag commit
  if [[ $version == nightly ]]; then
    tag=refs/tags/pipelines-nightly
    if ! commit=$(git -C "$repo" rev-parse --quiet --verify "$tag^{commit}"); then
      echo "This checkout has no pipelines-nightly tag. Run git fetch --no-tags origin +$tag:$tag" >&2
      return 1
    fi
    if [[ $revision == "$commit" ]]; then
      echo "$commit"
      return 0
    fi
    if git -C "$repo" cat-file -e "$revision^{commit}" 2>/dev/null; then
      echo "The nightly images are from $revision, but the pipelines-nightly tag is $commit." >&2
    else
      echo "The nightly images are from $revision, which isn't in this repo: they were built before Pipelines moved into this repo, or in another checkout." >&2
    fi
    echo "Build them again in $repo/pipelines with (umask 022; ./scripts/platform local release nightly), or pin a release in toolkit.env." >&2
    return 1
  fi

  tag=refs/tags/pipelines-v$version
  commit=$revision
  # Images built before Pipelines moved here name a commit of its old repo. The version's tag
  # names the same files in this one.
  if grep -Fqsx "$revision $version" "$repo/pipelines/deploy/release-commits.txt"; then
    commit=$(git -C "$repo" rev-parse --quiet --verify "$tag^{commit}") || commit=
  fi
  if [[ -n $commit && $(git -C "$repo" show "$commit:pipelines/VERSION" 2>/dev/null) == "$version" ]]; then
    echo "$commit"
    return 0
  fi
  echo "The toolkit images are from $revision, which isn't toolkit $version in this repo. If this checkout doesn't have that release yet, run git fetch --no-tags origin $tag:$tag" >&2
  return 1
}

# Puts the files a client runs with in a new folder, whole or not at all.
# toolkit_files <repo> <commit> <folder>
toolkit_files() (
  mkdir -p "$(dirname "$3")"
  stage=$(mktemp -d "$(dirname "$3")/export.XXXXXXXX")
  trap 'rm -rf "$stage"' EXIT
  if ! git -C "$1" archive "$2:pipelines" contract.json CHANGELOG.md deploy/compose \
    scripts/run_context.py 2>/dev/null | tar -x -C "$stage" 2>/dev/null || [[ ! -s $stage/contract.json ]]; then
    echo "Can't read the toolkit's files at $2." >&2
    exit 1
  fi
  mv "$stage" "$3"
)

# The warehouse client.yaml names, when the pinned toolkit's contract lists it.
# toolkit_warehouse <client.yaml> <contract.json>
toolkit_warehouse() {
  local warehouse
  warehouse=$(sed -n "s/^warehouse:[[:space:]]*[\"']\{0,1\}\\([a-z]*\\).*/\\1/p" "$1")
  if ! jq -e --arg name "$warehouse" '.client_yaml.warehouses | index($name) != null' "$2" >/dev/null; then
    echo "client.yaml's warehouse is '$warehouse', but the pinned toolkit runs only $(jq -r '.client_yaml.warehouses | join(", ")' "$2")." >&2
    return 1
  fi
  echo "$warehouse"
}
