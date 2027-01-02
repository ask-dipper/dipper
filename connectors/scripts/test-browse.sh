#!/bin/sh
# platform.d/browse.sh copies the local databases as root. The copies hold
# private data, so they go to the person who ran it, who can then delete them,
# and a copy that fails is an error, not a missing warehouse.
set -eu
browse_work=$(mktemp -d)
trap 'rm -rf "$browse_work"' EXIT
mkdir -p "$browse_work/bin" "$browse_work/state/working" "$browse_work/state/ingestion/shop/local"
echo warehouse > "$browse_work/state/working/warehouse.duckdb"
echo raw > "$browse_work/state/ingestion/shop/local/shop.duckdb"
export BROWSE_WORK="$browse_work" TMPDIR="$browse_work"
# Stand-ins: the container's root-only chown, and the DuckDB UI.
cat > "$browse_work/bin/chown" <<'STUB'
#!/bin/sh
echo "$*" > "$BROWSE_WORK/owner"
STUB
cat > "$browse_work/bin/duckdb" <<'STUB'
#!/bin/sh
echo "$*" > "$BROWSE_WORK/opened"
STUB
chmod +x "$browse_work/bin/chown" "$browse_work/bin/duckdb"
export PATH="$browse_work/bin:$PATH"

# Runs the container's script, its last argument, on folders of this machine.
compose() {
    for browse_argument do
        case "$browse_argument" in *:/out) browse_out=${browse_argument%:/out} ;; esac
    done
    sh -c "$(printf '%s\n' "$browse_argument" |
        sed -e "s|/state/|$browse_work/state/|g" -e "s|/out|$browse_out|g")"
}
( . scripts/platform.d/browse.sh ) > /dev/null
grep -q "raw_shop.duckdb' as raw_shop .*warehouse.duckdb' as warehouse" "$browse_work/opened"
grep -Eqx -e "-R $(id -u):[0-9]+ $browse_work/analytics-browse\..*" "$browse_work/owner"
[ -z "$(find "$browse_work" -name 'analytics-browse.*')" ]

# The warehouse is there but cannot be copied.
rm "$browse_work/state/working/warehouse.duckdb" "$browse_work/opened"
mkdir "$browse_work/state/working/warehouse.duckdb"
if ( . scripts/platform.d/browse.sh ) > /dev/null 2>&1; then
    echo 'Opened the databases without the warehouse that could not be copied' >&2
    exit 1
fi
[ ! -e "$browse_work/opened" ]
echo 'Browsing local data leaves no copy behind'
