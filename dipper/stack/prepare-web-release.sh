#!/usr/bin/env bash
# restart.sh holds this release's lock while we create its checkout, install and build.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
release=$1
commit=$2
tag=$3
if [[ ! -d $release ]]; then
  git -C "$root" worktree add --quiet --detach "$release" "$commit"
fi
cd "$release/dipper"
if [[ $(git rev-parse HEAD) != "$commit" || -n $(git status --porcelain) ]]; then
  echo "$release is not a clean checkout of $tag. Remove it with git worktree remove, then restart." >&2
  exit 2
fi
pnpm install --frozen-lockfile
# Outside the marker below, so a restart that couldn't reach GitHub is made good by a later one.
# Without this library the server reads everything in TypeScript, only slower for large files.
if [[ -f packages/core/src/native/download.ts ]]; then
  pnpm setup:native || echo "The optional native library could not be installed. Using TypeScript." >&2
fi
# Each release needs its own browser version to draw screenshots and PDFs. It is quick once there.
pnpm --filter @dipper/core exec playwright install chromium-headless-shell ||
  echo "The browser for screenshots and PDFs could not be installed. The next restart tries again." >&2
# Keep the completion marker in this worktree's private git directory. A later restart
# can then distinguish a damaged build (even a missing dist/) from a first build.
marker=$(git rev-parse --git-path dipper-web-built)
if [[ ! -f $marker ]]; then
  # Older tags can only build the library, which takes a Rust toolchain.
  if [[ ! -f packages/core/src/native/download.ts ]] && command -v cargo >/dev/null; then
    pnpm setup:native || echo "The optional native library could not be built. Using TypeScript." >&2
  fi
  pnpm --filter @dipper/ui build
fi
stack/check-web-build.sh
touch "$marker"
