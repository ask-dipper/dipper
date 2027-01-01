# shellcheck shell=sh
# summary: Drill the record of loaded days on the running CI stack's Postgres
# targets: ci

# ADR 0124. The package's tests use SQLite, so this covers what only Postgres
# and a real Dagster instance show: runs that record at once, a run killed
# before it records, the import, and a backup and restore.
load_record_drill=packages/ingestion/tests/load_record_drill.py
load_record_psql() {
    compose exec -T postgres psql --username=dagster --no-align --tuples-only \
        --set=ON_ERROR_STOP=1 "$@"
}
# Every row of each table, in one order.
load_record_rows() {
    for load_record_table in loaded_days snapshot_reads imports; do
        load_record_psql --dbname="$1" --command="select row_to_json(held)::text
            from load_record.$load_record_table held order by 1" || return
    done
}

compose exec -T ingestion python - load < "$load_record_drill" || exit $?

# A dump of Dagster's database, as a stack's backup takes, holds the record.
load_record_restored=load_record_restored
load_record_psql --dbname=dagster --command="create database $load_record_restored" || exit $?
# shellcheck disable=SC2016 # The container's shell expands $1.
compose exec -T postgres sh -ec '
    pg_dump --username=dagster --dbname=dagster --format=custom --file=/tmp/drill.dump
    pg_restore --username=dagster --dbname="$1" --exit-on-error /tmp/drill.dump
    rm /tmp/drill.dump' sh "$load_record_restored" || exit $?
load_record_before=$(load_record_rows dagster) || exit $?
load_record_after=$(load_record_rows "$load_record_restored") || exit $?
load_record_psql --dbname=dagster --command="drop database $load_record_restored" || exit $?
if [ -z "$load_record_before" ] || [ "$load_record_before" != "$load_record_after" ]; then
    echo 'The restored load record differs from the one backed up' >&2
    exit 1
fi

compose exec -T ingestion python - drop < "$load_record_drill" || exit $?
