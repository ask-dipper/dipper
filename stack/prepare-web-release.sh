#!/usr/bin/env bash
# restart.sh holds this release's lock while we create its checkout, install and build.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
release=$1
commit=$2
tag=$3
folder=$4
if [[ ! -d $release ]]; then
  git -C "$root" worktree add --quiet --detach "$release" "$commit"
fi
cd "$folder"
if [[ $(git rev-parse HEAD) != "$commit" || -n $(git status --porcelain) ]]; then
  echo "$release is not a clean checkout of $tag. Remove it with git worktree remove, then restart." >&2
  exit 2
fi
if [[ ! -x stack/check-web-build.sh ]]; then
  echo "$tag predates the built web launcher. Pin a Dipper release that supports it before restarting." >&2
  exit 2
fi
pnpm install --frozen-lockfile
# Keep the completion marker in this worktree's private git directory. A later restart
# can then distinguish a damaged build (even a missing dist/) from a first build.
marker=$(git rev-parse --git-path dipper-web-built)
if [[ ! -f $marker ]]; then
  # Older tags have no native reader. A host without a working Rust toolchain
  # can still serve every download through the TypeScript reader.
  if [[ -f packages/core/native/Cargo.toml ]] && command -v cargo >/dev/null; then
    pnpm setup:native || echo "The optional Cube reader could not be built. Using TypeScript." >&2
  fi
  pnpm --filter @dipper/ui build
fi
stack/check-web-build.sh
touch "$marker"
