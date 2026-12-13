#!/usr/bin/env bash
# Sourced by the scripts that start Dipper on a laptop: exports the settings in the client
# folder's .env, when DIPPER_CLIENT_DIR names one, and then those in this repo's .env
# (.env.example). A setting already in the environment wins, so the client's .env wins over this
# repo's, and an empty line is left unset. Lines are read as text and never run.

# shellcheck source=stack/private-settings.sh
source "$(dirname "${BASH_SOURCE[0]}")/private-settings.sh"

export_unset_setting() {
  if [[ -z ${!1+set} ]]; then
    export "$1=$2"
  fi
}

load_env() {
  each_private_setting "$1" export_unset_setting
}

# A client's .env holds its secrets and warehouse login, so it loads only while its own git repo
# ignores it. Its value is never printed.
load_client_env() {
  local dir=$1
  [[ -e $dir/.env || -L $dir/.env ]] || return 0
  if ! git -C "$dir" check-ignore -q .env; then
    echo "$dir/.env must be ignored by that folder's git repo. Add .env to its .gitignore." >&2
    return 1
  fi
  load_env "$dir/.env"
}

if [[ -n ${DIPPER_CLIENT_DIR:-} ]]; then
  load_client_env "$DIPPER_CLIENT_DIR" || return 1
fi
load_env "${DIPPER_ENV_FILE:-$(dirname "${BASH_SOURCE[0]}")/../.env}"
