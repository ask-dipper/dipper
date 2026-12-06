#!/usr/bin/env bash
# Sourced by restart.sh. A client's dipper.env may name the systemd --user service that runs its
# live web app, as DIPPER_WEB_SERVICE=<name>.service. Then `pnpm client:restart` runs that service
# from the pinned release instead of starting a web app of its own on port 5173: it writes the
# service's drop-in override.conf, reloads systemd when the file changed, restarts the service,
# and waits until it answers (docs/new-client.md). Linux with systemd only.

# The service dipper.env names in DIPPER_WEB_SERVICE, or nothing.
web_service_of() {
  sed -n 's/^DIPPER_WEB_SERVICE=//p' "$1/dipper.env" 2>/dev/null | tail -n 1 | tr -d "\"'\r" || true
}

# Whether systemd reads the path as itself in a unit file, quoted where it can be.
plain_unit_path() {
  [[ $1 == /* && $1 != *[%\$\"\\]* && $1 != *$'\n'* ]]
}

# Refuses, before anything stops, a service this machine can't restart from the release.
# check_web_service <service> <client folder> <release folder> <.env file>
check_web_service() {
  local service=$1 path state
  if [[ ! $service =~ ^[A-Za-z0-9@_.:-]+\.service$ ]]; then
    echo "DIPPER_WEB_SERVICE=$service in dipper.env is not a systemd service name, such as beta-web.service." >&2
    exit 2
  fi
  if [[ $(uname -s) != Linux ]] || ! command -v systemctl >/dev/null; then
    echo "DIPPER_WEB_SERVICE needs Linux with systemd, and this machine has none. Remove it from dipper.env here." >&2
    exit 2
  fi
  state=$(systemctl --user show --property LoadState --value "$service" 2>/dev/null || true)
  if [[ $state != loaded ]]; then
    echo "$service is not a service of systemctl --user on this machine, so client:restart can't restart it (docs/new-client.md)." >&2
    exit 2
  fi
  for path in "${@:2}"; do
    if ! plain_unit_path "$path"; then
      echo "$path has a character a systemd unit can't hold: %, \$, a quote, or a backslash." >&2
      exit 2
    fi
  done
  web_service_drop_in=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$service.d/override.conf
  if ! mkdir -p "$(dirname "$web_service_drop_in")" 2>/dev/null ||
    [[ ! -w $(dirname "$web_service_drop_in") || (-e $web_service_drop_in && ! -w $web_service_drop_in) ]]; then
    echo "Can't write $web_service_drop_in, which runs $service from the release." >&2
    exit 2
  fi
  web_service_url=$(systemctl --user show --property Environment --value "$service" |
    sed -n 's/.*DIPPER_WEB_URL=\(http:\/\/[^ "]*\).*/\1/p')
  # stack/web.sh serves here when the service sets no DIPPER_WEB_URL.
  web_service_url=${web_service_url:-http://127.0.0.1:5173}
}

# Points the service at the release, restarts it, and waits until it answers.
# restart_web_service <service> <client folder> <release folder> <.env file> <sandbox image>
restart_web_service() {
  local service=$1 client=$2 release=$3 env_file=$4 image=$5 text state
  text="# Written by Dipper's pnpm client:restart: it runs the Dipper release the client's
# dipper.env pins. Each restart replaces this file.
[Service]
WorkingDirectory=$release
Environment=\"DIPPER_ENV_FILE=$env_file\"
Environment=\"DIPPER_SANDBOX_IMAGE=$image\"
Environment=\"DIPPER_STACK_WAIT_SECONDS=120\"
ExecStart=
ExecStart=\"$release/stack/web.sh\" --chat \"$client\" --fixed-port"
  if [[ ! -f $web_service_drop_in || $(<"$web_service_drop_in") != "$text" ]]; then
    printf '%s\n' "$text" >"$web_service_drop_in.new"
    mv "$web_service_drop_in.new" "$web_service_drop_in"
    systemctl --user daemon-reload
  fi
  echo "Restarting $service from $release."
  systemctl --user restart "$service"
  for _ in {1..120}; do
    state=$(systemctl --user is-active "$service" || true)
    case $state in
      failed|inactive) break ;;
      active)
        if curl --fail --silent --output /dev/null --max-time 2 "$web_service_url"; then
          return 0
        fi
        ;;
    esac
    sleep 1
  done
  echo "$service didn't answer at $web_service_url. See journalctl --user -u $service." >&2
  exit 1
}
