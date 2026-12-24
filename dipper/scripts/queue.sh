#!/bin/sh
# Runs a heavy command, such as the tests, once no other heavy command is running on this machine.
# Several checkouts share one laptop, and two test runs at once leave it too slow to use. A command
# started inside a queued command runs at once, since its parent already holds the place.
#
# The command gets 30 minutes. When it ends, is stopped, or runs out of time, every process it
# started and left behind is stopped too, so none keeps running and holding memory afterwards.
# A stopped command gets a minute to clean up, such as to take its containers down.
# Usage: scripts/queue.sh <command> [arguments]
set -eu
lock=/tmp/heavy-checks.lock
limit_seconds=1800
grace_seconds=60

if [ -n "${HEAVY_CHECKS_QUEUED:-}" ]; then
  exec "$@"
fi

# With the place held, this script starts itself again as below. The command's time starts here,
# so a wait in the queue costs it none. Whoever started the queue stops what the command leaves.
if [ "${1:-}" = --holding ]; then
  queue=$2
  shift 2
  export HEAVY_CHECKS_QUEUED=1
  "$@" &
  command=$!
  (
    sleep "$limit_seconds"
    echo "Stopped after $limit_seconds seconds: $*" >&2
    # The queue stops the whole group. A signal to the command alone would leave a shell waiting
    # for its child before it runs its trap. Without a queue, the group stops itself.
    kill -TERM "$queue" 2>/dev/null || kill -TERM 0
  ) &
  status=0
  wait "$command" || status=$?
  exit "$status"
fi

# Job control gives the queued command a process group of its own, so one signal reaches all of
# it: the wait for the place, the command, its timer, and everything the command started.
# Without a terminal, as in CI, Linux's sh has no job control, so setsid makes the group there.
# Left in the shell's own group, the timer outlived the command and held the run open.
# macOS has lockf and Linux has flock. Either one frees the place when the command ends or dies.
group=""
if command -v setsid >/dev/null 2>&1; then
  group=setsid
else
  set -m
fi
if command -v lockf >/dev/null 2>&1; then
  if ! lockf -k -s -t 0 "$lock" true; then
    echo "Waiting for another test run on this machine to finish." >&2
  fi
  $group lockf -k "$lock" "$0" --holding "$$" "$@" &
elif command -v flock >/dev/null 2>&1; then
  if ! flock -n "$lock" true; then
    echo "Waiting for another test run on this machine to finish." >&2
  fi
  $group flock "$lock" "$0" --holding "$$" "$@" &
else
  $group "$0" --holding "$$" "$@" &
fi
job=$!

# dash, Linux's sh, takes no `--` before the group.
finish() {
  seconds=$1
  trap '' INT TERM HUP
  kill -TERM "-$job" 2>/dev/null || return 0
  # A process that ignores the request is killed.
  while [ "$seconds" -gt 0 ]; do
    kill -0 "-$job" 2>/dev/null || return 0
    sleep 1
    seconds=$((seconds - 1))
  done
  kill -KILL "-$job" 2>/dev/null || return 0
}
trap 'finish "$grace_seconds"; exit 130' INT
trap 'finish "$grace_seconds"; exit 143' TERM
trap 'finish "$grace_seconds"; exit 129' HUP

status=0
wait "$job" || status=$?
# The command has ended, so what it left has no cleanup to finish.
finish 5
exit "$status"
