#!/bin/sh
# The checks that need no container and finish in seconds. Every check lane runs them before its
# package, so one failure here stops them all. The repository's push hook runs them too.
# Run from the root of this tree.
set -eu

sh scripts/check-versions.sh
# The raw columns transformations reads equal the ones ingestion declares.
python3 scripts/raw_columns.py
# Ingestion's shared-staging sources and dbt's meta.connections sources agree.
python3 scripts/staging_agreement.py
# A name that contract.json no longer lists, or retypes, since the last release
# has a "Breaking:" entry in CHANGELOG.md.
python3 scripts/contract_changes.py
# The table of records in docs/adrs/README.md equals the records.
python3 scripts/adr_index.py
# Each Dagster instance file equals the template with its run limits.
python3 scripts/dagster_instances.py
# No tracked file names a client; fixtures use made-up values.
python3 scripts/client_identifiers.py
# Code imports each run tag from run_tags.py instead of spelling it again.
python3 scripts/run_tag_spellings.py
# Every lint or type suppression names its rule and gives a reason.
python3 scripts/check_suppressions.py
# Each agent guide stays within 80 lines, with a CLAUDE.md link beside it.
python3 scripts/agents_md.py
# Every tracked test_*.py or *_test.py is collected by a test run.
python3 scripts/uncollected_tests.py
# Each file's excess over the size limits stays within size-limits.json.
sh scripts/check-size.sh
