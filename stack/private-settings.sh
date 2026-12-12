#!/usr/bin/env bash
# Check only metadata. Leave existing files alone and keep their contents out of errors.
require_private_settings() {
  local file=$1
  if [[ $file != /* ]]; then
    file=$PWD/$file
  fi
  if [[ -O $file && -r $file ]] &&
    [[ $(find "$file" -maxdepth 0 -type f -links 1 \( -perm 0600 -o -perm 0400 \) -print) == "$file" ]]; then
    return 0
  fi
  echo "$file must be a regular file you own with no links and mode 0600 or 0400." >&2
  return 1
}
