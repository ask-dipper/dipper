# shellcheck shell=sh
# summary: NOT FOR MERGE. Build the check image and run the measured tests
# targets: ci
compose --profile checks --profile toolkit build transformations-check || exit $?
compose --profile checks --profile toolkit run --rm --no-deps --pull never -T \
    -e DBT_CHECKS=all transformations-check
