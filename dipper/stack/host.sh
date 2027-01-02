#!/usr/bin/env bash
# Sourced by the scripts that run a client's stack: client.sh, restart.sh, and web.sh.
# client_folder <client> finds the folder a person names.
# A client's dipper.env names the one machine that runs it, as DIPPER_HOST=<its `hostname -s`>, so
# its stack never starts on two machines (docs/release-policy.md). check_host <client folder> returns 2 with
# a message naming that machine when this one has another short name. When dipper.env names none,
# it warns and goes on, so a client made before DIPPER_HOST runs until it is pinned. Acme, whose
# client.yaml says `client: acme`, runs on any machine: fixtures/client and every copy of it.

# The client's folder, from the folder itself or its name in clients/ beside this checkout, or in
# DIPPER_CLIENTS_DIR.
client_folder() {
  local clients=${DIPPER_CLIENTS_DIR:-} dir=$1
  [[ -n $clients ]] || clients=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/clients
  if [[ $dir != */* && ! -d $dir ]]; then
    dir=$clients/$dir
  fi
  if ! (cd "$dir" 2>/dev/null && pwd); then
    echo "$1 is not a client folder, and there is no $clients/$1." >&2
    return 2
  fi
}

# Whether the folder is Acme, the made-up client: fixtures/client or a copy of it.
is_acme() {
  [[ $(sed -n "s/^client:[[:space:]]*[\"']\{0,1\}\([A-Za-z0-9_-]*\).*/\1/p" "$1/client.yaml" 2>/dev/null || true) == acme ]]
}

# The client folder this process, and every one it starts, has checked, so the check speaks once.
check_host() {
  local dir name expected here
  dir=$(cd "$1" 2>/dev/null && pwd) || return 0
  [[ ${DIPPER_HOST_CHECKED:-} != "$dir" ]] || return 0
  name=$(basename "$dir")
  if is_acme "$dir"; then
    return 0
  fi
  expected=$(sed -n 's/^DIPPER_HOST=//p' "$dir/dipper.env" 2>/dev/null | tail -n 1 | tr -d "\"' \t\r" || true)
  here=$(uname -n)
  here=${here%%.*}
  if [[ -z $expected ]]; then
    echo "Warning: $dir/dipper.env names no DIPPER_HOST, so nothing stops $name from running on two machines. If this machine runs it, add DIPPER_HOST=$here there and commit it (docs/release-policy.md)." >&2
  elif [[ $(tr '[:upper:]' '[:lower:]' <<<"${expected%%.*}") != $(tr '[:upper:]' '[:lower:]' <<<"$here") ]]; then
    echo "$name runs on $expected, not on this machine, $here: its dipper.env says DIPPER_HOST=$expected. Run it there. If it has moved here, change DIPPER_HOST in $dir/dipper.env and commit it (docs/release-policy.md)." >&2
    return 2
  fi
  export DIPPER_HOST_CHECKED=$dir
}
