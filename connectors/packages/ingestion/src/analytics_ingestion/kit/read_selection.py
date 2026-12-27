"""Keep a source's profile selection consistent through package recovery."""

from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.writes import Writes, open_writes


def open_selected(opened: Pipeline, selection: tuple[str, bool] | None) -> Writes:
    if selection is None:
        return open_writes(opened)
    if opened.has_pending_data:
        _check_selection(opened, selection)
    writes = open_writes(opened)
    # Recovery may have discarded a refused first extract. Sync again
    # before recording the choice in the recovered state.
    _check_selection(opened, selection)
    key, requested = selection
    with opened.managed_state() as state:
        options = state.setdefault("sources", {}).setdefault("read_selection", {})
        options[key] = requested
    return writes


def _check_selection(opened: Pipeline, selection: tuple[str, bool]) -> None:
    """Bind the population to dlt state, including an uncommitted package.

    Never sync over pending work. With a fresh local folder restore the
    warehouse copy before deciding whether this is the first load.
    """
    key, requested = selection
    pending = opened.has_pending_data
    if not pending:
        opened.sync_destination()
        if opened.first_run:
            with opened.sql_client() as client:
                if client.has_dataset():
                    raise ValueError(
                        f"{opened.pipeline_name}: cannot verify {key} for an "
                        "existing dataset without its load state"
                    )
    # Recovery compares a first extract's snapshot with local state.
    # Even an unmarked default package must stay untouched until then.
    options = opened.state.get("sources", {}).get("read_selection", {})
    retained = pending or not opened.first_run
    if retained and options.get(key, False) is not requested:
        raise ValueError(
            f"{opened.pipeline_name}: {key} differs from retained data. "
            "Reconnect with the original choice to resume without deleting data."
        )
