#!/usr/bin/env bash
# Run locally. Only the SSH stdin stream carries the token to the service account.
set +x
set -euo pipefail
unset token
repo=ask-dipper/feedback
list=false
if [[ ${1:-} == --list ]]; then list=true; shift; fi
if [[ ${1:-} == --help ]]; then
  echo 'Usage: pnpm feedback:setup [--list] [ssh-host ...] (default: dipper-01)'
  exit 0
fi
if (($# == 0)); then set -- dipper-01; fi
remote() {
  ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 "$@"
}

# Sent to the VPS and run as the service owner, never root.
configure() {
  set +x
  set -euo pipefail
  umask 077
  local unit=$1 action=$2 dir=$HOME/.config/dipper units=$HOME/.config/systemd/user
  XDG_RUNTIME_DIR=/run/user/$(id -u)
  export XDG_RUNTIME_DIR
  [[ -f $units/$unit && -O $units/$unit && ! -L $units/$unit ]] || exit 1
  if [[ $action == restart ]]; then
    systemctl --user try-restart "$unit"
    exit
  fi
  systemctl --user is-enabled --quiet "$unit"
  [[ $action == install ]] || exit 0
  local secret drop=$units/$unit.d
  IFS= read -rs secret
  [[ $secret =~ ^github_pat_[[:alnum:]_]+$ ]] || exit 1
  mkdir -p "$dir" "$drop"
  [[ ! -L $dir && ! -L $drop && -O $dir && -O $drop ]] || exit 1
  # Not local: when a command fails, the trap runs after the function's own variables are gone.
  tmp=
  trap 'rm -f -- "$tmp"' EXIT
  tmp=$(mktemp "$dir/.feedback.XXXXXXXX")
  printf 'DIPPER_PRIVATE_FEEDBACK_REPO=%s\nDIPPER_PRIVATE_FEEDBACK_TOKEN=%s\n' "$3" "$secret" > "$tmp"
  unset secret
  [[ ! -d $dir/feedback.env ]] || exit 1
  mv -f "$tmp" "$dir/feedback.env"
  tmp=$(mktemp "$drop/.feedback.XXXXXXXX")
  printf '[Service]\nEnvironmentFile=%%h/.config/dipper/feedback.env\n' > "$tmp"
  [[ ! -d $drop/feedback.conf ]] || exit 1
  mv -f "$tmp" "$drop/feedback.conf"
  trap - EXIT
  systemctl --user daemon-reload
}

# Quote the function as one shell argument, without putting the credential in it.
script=$(declare -f configure)
script=${script//\'/\'\\\'\'}
service() {
  local host owner unit
  read -r host owner unit <<< "$1"
  remote "$host" "sudo -n -Hu $owner bash -c '$script; configure $unit $2 $repo'"
}

targets=()
for host in "$@"; do
  [[ $host =~ ^[a-zA-Z0-9][a-zA-Z0-9_.@-]*$ ]] || { echo 'Expected an SSH host.' >&2; exit 1; }
  echo "Finding Dipper web services on $host …"
  found=$(remote "$host" 'sudo -n find /srv -mindepth 5 -maxdepth 5 -type f -path "*/.config/systemd/user/*" \( -name "*-web.service" -o -name "askdipper-demo.service" \) -exec grep -qi dipper {} \; -printf "%u %f\n"' </dev/null)
  [[ -n $found ]] || { echo "No Dipper services found on $host." >&2; exit 1; }
  while read -r owner unit; do
    [[ $owner =~ ^[a-z_][a-z0-9_-]*$ && $owner != root && $unit =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.service$ ]] || exit 1
    target="$host $owner $unit"
    echo "  $target"
    service "$target" check </dev/null
    targets+=("$target")
  done <<< "$found"
done
if $list; then exit 0; fi
echo "Only approve Dipper web services you manage. Older releases ignore these settings."
approved=()
for target in "${targets[@]}"; do
  printf 'Allow %s to use %s? Type the service name, or Enter to skip: ' "$target" "$repo"
  read -r answer
  if [[ $answer == "${target##* }" ]]; then approved+=("$target"); fi
done
[[ ${#approved[@]} -gt 0 ]] || exit 0
targets=("${approved[@]}")
printf 'Fine-grained GitHub token (hidden, Issues read/write on %s only): ' "$repo"
IFS= read -rs token
printf '\n'
[[ $token =~ ^github_pat_[[:alnum:]_]+$ ]] || { echo 'Expected a fine-grained token.' >&2; exit 1; }
for target in "${targets[@]}"; do
  echo "Installing: $target"
  printf '%s\n' "$token" | service "$target" install
done
unset token
printf 'Type RESTART to restart running web services now, or Enter to defer: '
read -r answer
if [[ $answer == RESTART ]]; then
  for target in "${targets[@]}"; do
    echo "Restarting if active: $target"
    service "$target" restart </dev/null
  done
else
  echo 'Settings take effect at the next web service restart.'
fi
