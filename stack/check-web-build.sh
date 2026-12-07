#!/usr/bin/env bash
# Check the two UI entry points and the browser assets, including routes Vite loads on demand.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dist=$root/packages/ui/dist

incomplete() {
  echo "An incomplete web build in $dist is missing $1. In $root run pnpm --filter @dipper/ui build." >&2
  exit 2
}
for page in index.html view.html; do
  [[ -s $dist/$page ]] || incomplete "$page"
done
assets=$(grep -Eo '(src|href)="/assets/[^"]+"' "$dist/index.html") || incomplete "browser assets in index.html"
entry=0
while IFS= read -r attribute; do
  path=${attribute#*=\"}
  path=${path%\"}
  [[ -s $dist$path ]] || incomplete "$path"
  if [[ $attribute == src=* && $path == *.js ]]; then entry=1; fi
done <<<"$assets"
[[ $entry == 1 ]] || incomplete "the browser entry script"

manifest=$dist/.vite/manifest.json
[[ -s $manifest ]] || incomplete "the browser asset manifest"
files=$(jq -er 'select(.["index.html"].isEntry == true) |
  [.[] | .file, .css[]?, .assets[]?] | unique[]' "$manifest") || incomplete "a valid browser asset manifest"
while IFS= read -r path; do
  [[ -s $dist/$path ]] || incomplete "$path"
done <<<"$files"
