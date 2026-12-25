#!/usr/bin/env bash
# Sourced by restart.sh. A client pins the version of Dipper Connectors it runs in toolkit.env, and the images
# of that version name the commit they were built from. These functions find that commit in this
# repo, take the files the client runs with from its connector library, and check the client's
# warehouse against them. They read only what the library publishes. Each one that can't says why.

# Published tags and their commits are immutable. Read each release from the folder
# it shipped in, including releases whose images predate the folder rename.
toolkit_tag() {
  local suffix=v$2
  if [[ $2 == nightly ]]; then suffix=nightly; fi
  # Once the new nightly has been fetched, never accept an older build in its place.
  if ! git -C "$1" show-ref --verify --quiet "refs/tags/connectors-$suffix" &&
    git -C "$1" show-ref --verify --quiet "refs/tags/pipelines-$suffix"; then
    echo "refs/tags/pipelines-$suffix"
  else
    echo "refs/tags/connectors-$suffix"
  fi
}

toolkit_tree() {
  if git -C "$1" cat-file -e "$2:connectors" 2>/dev/null; then
    echo "$2:connectors"
  else
    echo "$2:pipelines"
  fi
}

# The commit of this repo that holds a pinned toolkit, given the commit its images name.
# toolkit_commit <repo> <version, or nightly> <commit the images name>
toolkit_commit() {
  local repo=$1 version=$2 revision=$3 tag commit tree
  if [[ $version == nightly ]]; then
    tag=$(toolkit_tag "$repo" "$version")
    if ! commit=$(git -C "$repo" rev-parse --quiet --verify "$tag^{commit}"); then
      echo "This checkout has no connectors-nightly tag. Run git fetch --no-tags origin +$tag:$tag" >&2
      return 1
    fi
    if [[ $revision == "$commit" ]]; then
      echo "$commit"
      return 0
    fi
    if git -C "$repo" cat-file -e "$revision^{commit}" 2>/dev/null; then
      echo "The nightly images are from $revision, but the ${tag#refs/tags/} tag is $commit." >&2
    else
      echo "The nightly images are from $revision, which isn't in this repo: they were built before Dipper Connectors moved into this repo, or in another checkout." >&2
    fi
    echo "Fetch connectors-nightly, then build again in $repo/connectors with (umask 022; ./scripts/platform local release nightly), or pin a release in toolkit.env." >&2
    return 1
  fi

  commit=$revision
  # Images built in the archived repository name a commit from there. Its
  # version's original tag names the same files in this repository.
  if grep -Fqsx "$revision $version" "$repo/connectors/deploy/release-commits.txt"; then
    tag=refs/tags/pipelines-v$version
    if ! commit=$(git -C "$repo" rev-parse --quiet --verify "$tag^{commit}"); then
      echo "This checkout has no ${tag#refs/tags/} tag. Run git fetch --no-tags origin $tag:$tag" >&2
      return 1
    fi
  fi
  tree=$(toolkit_tree "$repo" "$commit")
  if [[ $(git -C "$repo" show "$tree/VERSION" 2>/dev/null) == "$version" ]]; then
    echo "$commit"
    return 0
  fi
  # Without a tag or its commit, this checkout cannot tell which prefix it used.
  echo "The toolkit images are from $revision, which isn't toolkit $version in this repo. If this checkout doesn't have that release yet, run git fetch --no-tags origin 'refs/tags/connectors-v*:refs/tags/connectors-v*' 'refs/tags/pipelines-v*:refs/tags/pipelines-v*'" >&2
  return 1
}

# Puts the files a client runs with in a new folder, whole or not at all.
# toolkit_files <repo> <commit> <folder>
toolkit_files() (
  mkdir -p "$(dirname "$3")"
  stage=$(mktemp -d "$(dirname "$3")/export.XXXXXXXX")
  trap 'rm -rf "$stage"' EXIT
  tree=$(toolkit_tree "$1" "$2")
  if ! git -C "$1" archive "$tree" contract.json CHANGELOG.md deploy/compose \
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

# Check with the candidate parser while the previous location is still available
# to repair the file. No credentials, network, or other client files are needed.
# toolkit_check <client.yaml> <version>
toolkit_check() {
  docker run --rm --pull never --network none \
    --mount "type=bind,source=$1,target=/etc/analytics/client.yaml,readonly" \
    --entrypoint analytics-client-config "analytics-ingestion:$2" check /etc/analytics/client.yaml || {
    echo "Could not validate $1. Nothing was stopped. For an invalid audit calendar, repair it in Dipper before restarting." >&2
    return 1
  }
}

# The group that owns Docker's socket on Linux. Dagster's containers join it to start each job's
# container, and without it every job fails as it starts. Docker Desktop's socket needs no group.
# Prints nothing where there is nothing to set, or where the environment or connectors.env sets it.
# toolkit_socket_group <connectors.env> <Docker's socket>
toolkit_socket_group() {
  if [[ $(uname -s) != Linux || -n ${DOCKER_SOCKET_GID:-} || ! -e $2 ]] ||
    grep -Eq '^[[:space:]]*(export[[:space:]]+)?DOCKER_SOCKET_GID=.' "$1"; then
    return 0
  fi
  stat -Lc %g "$2"
}
