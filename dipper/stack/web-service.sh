#!/usr/bin/env bash
# Sourced by restart.sh. A client's dipper.env may name the systemd --user service that runs its
# live web app, as DIPPER_WEB_SERVICE=<name>.service. Then `pnpm client:restart` runs that service
# from the pinned release instead of starting a web app of its own on port 5173: it writes the
# service's drop-in override.conf, reloads systemd when the file changed, restarts the service,
# and waits until the service's own process answers (docs/new-client.md). Linux with systemd only.

# The service dipper.env names in DIPPER_WEB_SERVICE, or nothing.
web_service_of() {
  sed -n 's/^DIPPER_WEB_SERVICE=//p' "$1/dipper.env" 2>/dev/null | tail -n 1 | tr -d "\"' \t\r" || true
}

# Whether systemd reads the path as itself in a unit file, quoted where it can be.
plain_unit_path() {
  [[ $1 == /* && $1 != *[%\$\"\\]* && $1 != *$'\n'* ]]
}

# The first line of the drop-in Dipper writes, by which it knows the file is its own.
web_service_header="# Written by Dipper's pnpm client:restart: it runs the Dipper release the client's"

# Refuses, before anything stops, a service this machine can't restart from the release.
# check_web_service <service> <path the drop-in names>...
check_web_service() {
  local service=$1 path state
  if [[ ! $service =~ ^[A-Za-z0-9@_.:-]+\.service$ ]]; then
    echo "DIPPER_WEB_SERVICE=$service in dipper.env is not a systemd service name, such as beta-web.service." >&2
    exit 2
  fi
  if [[ $(uname -s) != Linux ]] || ! command -v systemctl >/dev/null || ! command -v ss >/dev/null; then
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
  # An operator's own settings there would be lost, and a drop-in of Dipper's beside it would lose
  # to it, since systemd applies drop-ins in name order.
  # Another drop-in that sets ExecStart could win over Dipper's, and run an old release.
  local drop_in
  for drop_in in $(systemctl --user show --property DropInPaths --value "$service"); do
    if [[ $drop_in != "$web_service_drop_in" ]] && grep -q '^[[:space:]]*ExecStart[[:space:]]*=' "$drop_in" 2>/dev/null; then
      echo "$drop_in sets ExecStart, which client:restart sets in $web_service_drop_in to run the pinned release. Remove it from there, then run this again (docs/new-client.md)." >&2
      exit 2
    fi
  done
  [[ -e $web_service_drop_in ]] || return 0
  if [[ $(head -n 1 "$web_service_drop_in") != "$web_service_header" ]]; then
    echo "$web_service_drop_in isn't Dipper's, and client:restart replaces it on each restart. Move its settings to another drop-in in that folder, or delete it if Dipper wrote it, then run this again (docs/new-client.md)." >&2
    exit 2
  fi
  # One service runs one client: another client's would serve this one's app at its address.
  local owner
  owner=$(sed -n 's/^# Client: //p' "$web_service_drop_in" | head -n 1)
  if [[ -n $owner && $owner != "$2" ]]; then
    echo "$service runs $owner, not $2: its $web_service_drop_in says so. Give $(basename "$2") a service of its own in DIPPER_WEB_SERVICE." >&2
    exit 2
  fi
}

# The address the process serves on: DIPPER_WEB_URL in its environment, from the unit's
# Environment= or EnvironmentFile=, or else stack/web.sh's own.
served_url() {
  local url
  url=$(tr '\0' '\n' <"${DIPPER_PROC_DIR:-/proc}/$1/environ" 2>/dev/null | sed -n 's/^DIPPER_WEB_URL=//p' | tail -n 1 || true)
  echo "${url:-http://127.0.0.1:5173}"
}

# Dipper runs code on the daemon its service names in DOCKER_HOST, which may be one apart from the
# daemon that built the sandbox image (docs/new-client.md#isolate-code-runs). Copies the image there.
# share_sandbox_image <pid> <sandbox image>
share_sandbox_image() {
  local host
  host=$(tr '\0' '\n' <"${DIPPER_PROC_DIR:-/proc}/$1/environ" 2>/dev/null | sed -n 's/^DOCKER_HOST=//p' | tail -n 1 || true)
  if [[ -z $host ]] || docker --host "$host" image inspect "$2" >/dev/null 2>&1; then return 0; fi
  echo "Copying $2 to $host, where Dipper runs code."
  if ! docker save "$2" | docker --host "$host" load >/dev/null; then
    echo "Could not copy $2 to $host, so Dipper can't run code." >&2
    return 1
  fi
}

# Whether the process listens on the URL's port, and the URL answers.
answers() {
  local pid=$1 url=$2 port
  port=${url#*://}
  port=${port%%/*}
  if [[ $port == *:* ]]; then
    port=${port##*:}
  elif [[ $url == https://* ]]; then
    port=443
  else
    port=80
  fi
  [[ $port =~ ^[0-9]+$ ]] &&
    ss -Hltnp "sport = :$port" 2>/dev/null | grep -q "pid=$pid," &&
    curl --fail --silent --output /dev/null --max-time 2 "$url"
}

# Stops the service before the last look at Dagster, so it starts no load the restart would stop,
# and starts it again if the restart goes no further.
stop_web_service() {
  web_service_stopped=$1
  systemctl --user stop "$web_service_stopped"
  trap 'stop_maintenance; systemctl --user start "$web_service_stopped" || true' EXIT
}

# Points the service at the release, restarts it, and waits until its own process answers.
# restart_web_service <service> <client folder> <release folder> <.env file> <sandbox image>
#   <contract NAME=path> <changelog NAME=path> <data folder>
restart_web_service() {
  local service=$1 client=$2 release=$3 text state pid
  text="$web_service_header
# dipper.env pins. Each restart replaces this file.
# Client: $client
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=/usr/bin/env \"DIPPER_ENV_FILE=$4\" \"DIPPER_DATA_DIR=$8\" \"DIPPER_SANDBOX_IMAGE=$5\" \"DIPPER_STACK_WAIT_SECONDS=120\" \"$6\" \"$7\" \"$release/stack/web.sh\" --built --chat \"$client\" --fixed-port"
  if [[ ! -f $web_service_drop_in || $(<"$web_service_drop_in") != "$text" ]]; then
    printf '%s\n' "$text" >"$web_service_drop_in.new"
    mv "$web_service_drop_in.new" "$web_service_drop_in"
    systemctl --user daemon-reload
  # A reload that failed last time left systemd on the old file.
  elif [[ $(systemctl --user show --property NeedDaemonReload --value "$service") == yes ]]; then
    systemctl --user daemon-reload
  fi
  # What systemd runs now, which no other unit file may have changed.
  local runs
  runs=$(systemctl --user show --property ExecStart --value "$service")
  if [[ $runs != *"$release/stack/web.sh --built --chat $client --fixed-port"* ]]; then
    echo "$service still runs $runs, not $release/stack/web.sh. See systemctl --user cat $service." >&2
    exit 1
  fi
  stop_maintenance
  trap - EXIT
  echo "Restarting $service from $release."
  systemctl --user restart "$service"
  web_service_url=
  for ((i = 0; i < ${DIPPER_WEB_WAIT_SECONDS:-120}; i++)); do
    state=$(systemctl --user is-active "$service" || true)
    case $state in
      failed|inactive) break ;;
      active)
        pid=$(systemctl --user show --property MainPID --value "$service")
        if [[ $pid =~ ^[1-9][0-9]*$ ]]; then
          web_service_url=$(served_url "$pid")
          if answers "$pid" "$web_service_url"; then
            # Already there, unless the service was stopped or its daemon changed.
            share_sandbox_image "$pid" "$5"
            return
          fi
        fi
        ;;
    esac
    sleep 1
  done
  echo "$service didn't answer${web_service_url:+ at $web_service_url}. See journalctl --user -u $service." >&2
  exit 1
}
