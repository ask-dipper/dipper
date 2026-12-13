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

# Apply one assignment at a time. Only shell functions receive values. Never
# evaluate a line, interpolate a dollar sign or write a second settings file.
each_private_setting() {
  local file=$1 apply=$2 line name value
  [[ $file != /dev/null && ( -e $file || -L $file ) ]] || return 0
  require_private_settings "$file" || return 1
  while IFS= read -r line || [[ -n $line ]]; do
    [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    name=${BASH_REMATCH[1]}
    value=${BASH_REMATCH[2]}
    if [[ $value =~ ^\'(.*)\'$ || $value =~ ^\"(.*)\"$ ]]; then
      value=${BASH_REMATCH[1]}
    fi
    if [[ -z $value ]]; then
      continue
    fi
    "$apply" "$name" "$value" || return 1
  done <"$file"
}

# Keep logs and process records out of other accounts' reach. New files start
# private even when the caller's umask allows shared files. Existing files can
# belong to an active server, so never truncate them during preflight.
prepare_web_files() {
  local dir=$1 name file
  shift
  [[ $dir == /* ]] || dir=$PWD/$dir
  while [[ $dir == */ && $dir != / ]]; do dir=${dir%/}; done
  (umask 077 && mkdir -p "$dir") || return 1
  if [[ ! -O $dir || $(find "$dir" -maxdepth 0 -type d ! -perm -020 ! -perm -002 -print) != "$dir" ]]; then
    echo "$dir must be a real directory you own and only you can write." >&2
    return 1
  fi
  for name in "$@"; do
    file=$dir/$name
    if [[ ! -e $file && ! -L $file ]]; then
      (umask 077 && : >>"$file") || return 1
    fi
    if [[ ! -O $file || $(find "$file" -maxdepth 0 -type f -links 1 ! -perm -020 ! -perm -002 -print) != "$file" ]]; then
      echo "$file must be a regular file with one link, owned and writable only by you." >&2
      return 1
    fi
    chmod 0600 "$file" || return 1
  done
}

# Docker can mount a bucket key that the host CLI cannot open. Inspect only
# metadata and allow read access for the dedicated Cube group.
check_bucket_reader() {
  local path=$1 checkout=$2 folder
  [[ $path == /* && -f $path ]] || return 1
  folder=$(cd -P "$(dirname "$path")" && pwd -P) || return 1
  checkout=$(cd -P "$checkout" && pwd -P) || return 1
  [[ $folder != "$checkout" && $folder != "$checkout/"* ]] || return 1
  [[ $(find "$path" -maxdepth 0 -type f -links 1 ! -perm -020 ! -perm -004 ! -perm -002 -print) == "$path" ]]
}
