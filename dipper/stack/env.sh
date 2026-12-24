#!/usr/bin/env bash
# Sourced by the scripts that start Dipper on a laptop: exports the settings in the client
# folder's .env, when DIPPER_CLIENT_DIR names one, and then those in dipper/.env
# (.env.example). A setting already in the environment wins, so the client's .env wins over
# Dipper's, and an empty line is left unset. Lines are read as text and never run.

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
dipper_folder=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dipper_settings=${DIPPER_ENV_FILE:-$dipper_folder/.env}
# A checkout from before Dipper moved into dipper/ has its .env one folder up. Refuse, since a
# missing file is skipped and its settings would go without a word.
if [[ ! -e $dipper_settings && -e $dipper_folder/../.env ]]; then
  echo "Dipper's settings moved into dipper/. Run: mv $(dirname "$dipper_folder")/.env $dipper_folder/.env" >&2
  return 1
fi
load_env "$dipper_settings"
