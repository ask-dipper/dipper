#!/bin/sh
# queue.sh stops what a queued command leaves behind, runs the command at low
# priority unless asked for full speed, and runs HEAVY_CHECKS_BEFORE first;
# scripts/platform gives check containers the lowest CPU share unless asked for
# full speed. A private lock leaves the machine's queue alone.
set -eu
queue_source=$(pwd)/scripts/queue.sh
queue_fixture=$(mktemp -d)
trap 'rm -rf "$queue_fixture"' EXIT
export HEAVY_CHECKS_LOCK="$queue_fixture/lock"
unset HEAVY_CHECKS_QUEUED HEAVY_CHECKS_FULL_SPEED HEAVY_CHECKS_BEFORE HEAVY_CHECKS_LIMIT_SECONDS HEAVY_CHECKS_GRACE_SECONDS CI

# queued NAME=VALUE COMMAND...: the queue's setting goes through env, since an
# assignment before a function call can outlast it.
queued() {
    queued_setting=$1
    shift
    env "$queued_setting" sh "$queue_source" "$@" \
        > "$queue_fixture/out" 2> "$queue_fixture/err" < /dev/null
}
fail() {
    echo "test-queue: $*" >&2
    cat "$queue_fixture/out" "$queue_fixture/err" >&2
    exit 1
}

# What the command leaves behind is stopped, so it holds neither memory nor the
# place: the next queued command starts at once, with or without a terminal.
queued HEAVY_CHECKS_FULL_SPEED=0 sh -c 'sleep 300 & echo $!'
left=$(cat "$queue_fixture/out")
sleep 1
if kill -0 "$left" 2>/dev/null; then
    kill "$left"
    fail 'a process the command left behind still runs'
fi

# Without a terminal, a command that has ended frees the place at once: its
# timer does not hold the lock for the rest of the time limit.
started=$(date +%s)
queued HEAVY_CHECKS_FULL_SPEED=0 true
queued HEAVY_CHECKS_FULL_SPEED=0 echo second
[ "$(cat "$queue_fixture/out")" = second ] || fail 'the second command did not run'
[ $(($(date +%s) - started)) -lt 20 ] || fail "the second command waited for the first one's timer"

# A command that runs out of time is stopped, fails, and frees the place.
started=$(date +%s)
if queued HEAVY_CHECKS_LIMIT_SECONDS=2 sleep 300; then
    fail 'a command stopped for time succeeded'
fi
grep -q 'Stopped after 2 seconds' "$queue_fixture/err" || fail 'the stop gave no reason'
queued HEAVY_CHECKS_FULL_SPEED=0 echo after
[ "$(cat "$queue_fixture/out")" = after ] || fail 'a stopped command kept the place'
[ $(($(date +%s) - started)) -lt 30 ] || fail 'a stopped command held the place too long'

# verify holds its cleanup in a trap, which a shell runs only once its
# foreground child has ended. Both ways of stopping it end that child at once
# and let a cleanup of more than five seconds finish.
cat > "$queue_fixture/verify" <<'STUB'
#!/bin/sh
trap 'trap - EXIT; date +%s > "$0.cleaning"; sleep 7; touch "$0.cleaned"' EXIT
trap 'exit 143' TERM
touch "$0.started"
sleep 60
STUB
cleaned() {
    [ -f "$queue_fixture/verify.cleaned" ] || fail "$1: the command's cleanup was cut short"
    [ $(($(cat "$queue_fixture/verify.cleaning") - $2)) -lt 20 ] ||
        fail "$1: the cleanup waited for the command's child"
    rm "$queue_fixture"/verify.*
}
started=$(date +%s)
if queued HEAVY_CHECKS_LIMIT_SECONDS=2 sh "$queue_fixture/verify"; then
    fail 'a command stopped for time succeeded'
fi
cleaned 'out of time' "$started"
sh "$queue_source" sh "$queue_fixture/verify" > "$queue_fixture/out" 2> "$queue_fixture/err" < /dev/null &
queue_job=$!
while [ ! -f "$queue_fixture/verify.started" ]; do sleep 0.1; done
started=$(date +%s)
kill -TERM "$queue_job"
wait "$queue_job" || :
cleaned stopped "$started"

# A command that ignores the request is killed once its grace is over.
started=$(date +%s)
export HEAVY_CHECKS_GRACE_SECONDS=2
if queued HEAVY_CHECKS_LIMIT_SECONDS=1 sh -c 'trap "" TERM; sleep 60'; then
    fail 'a command killed for time succeeded'
fi
unset HEAVY_CHECKS_GRACE_SECONDS
[ $(($(date +%s) - started)) -lt 20 ] || fail 'a command that ignores the stop held the place'

# Measure a separate nice +10 so the OS applies its own limit (19 on Linux, 20 on macOS).
caller=$(ps -o nice= -p $$ | tr -d ' ')
low=$(nice -n 10 sh -c 'ps -o nice= -p $$' | tr -d ' ')
queued HEAVY_CHECKS_FULL_SPEED=0 sh -c 'ps -o nice= -p $$'
[ "$(tr -d ' ' < "$queue_fixture/out")" = "$low" ] || fail "expected nice $low"
queued HEAVY_CHECKS_FULL_SPEED=1 sh -c 'ps -o nice= -p $$'
[ "$(tr -d ' ' < "$queue_fixture/out")" = "$caller" ] || fail "expected nice $caller"

# HEAVY_CHECKS_BEFORE runs once the place is held and before the command; what
# it prints for a script goes nowhere, and what it says to a person stays.
cat > "$queue_fixture/before" <<'STUB'
#!/bin/sh
echo idle
echo 'Waiting for runs.' >&2
touch "$(dirname "$0")/waited"
STUB
chmod +x "$queue_fixture/before"
# shellcheck disable=SC2016 # The queued shell expands them.
queued HEAVY_CHECKS_BEFORE="$queue_fixture/before" \
    sh -c 'test -f "$0/waited" && test -n "$HEAVY_CHECKS_QUEUED" && echo ran' "$queue_fixture"
[ "$(cat "$queue_fixture/out")" = ran ] || fail 'the command ran before the wait'
grep -qx 'Waiting for runs.' "$queue_fixture/err" || fail 'the wait said nothing'
# A failing wait does not stop the command.
printf '#!/bin/sh\nexit 3\n' > "$queue_fixture/before"
queued HEAVY_CHECKS_BEFORE="$queue_fixture/before" echo ran
[ "$(cat "$queue_fixture/out")" = ran ] || fail 'a failing wait stopped the command'

# Check containers take the lowest CPU share, and Docker's default at full speed.
shares() {
    env "HEAVY_CHECKS_FULL_SPEED=$1" ./scripts/platform ci compose --profile checks config --format json \
        ingestion-check 2> "$queue_fixture/err" |
        python3 -c 'import json, sys; print(json.load(sys.stdin)["services"]["ingestion-check"]["cpu_shares"])'
}
[ "$(shares 0)" = 2 ] || fail 'check containers are not at the lowest CPU share'
[ "$(shares 1)" = 1024 ] || fail 'full speed kept a low CPU share'
if env HEAVY_CHECKS_FULL_SPEED=yes ./scripts/platform ci config --quiet 2> "$queue_fixture/err"; then
    fail 'HEAVY_CHECKS_FULL_SPEED=yes was accepted'
fi
grep -q 'HEAVY_CHECKS_FULL_SPEED is 1 or 0' "$queue_fixture/err" || fail 'no reason given'
