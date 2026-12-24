"""Google Sheets connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig
from analytics_client_config.sources import google_sheets as google_sheets_config

from analytics_ingestion.kit.settings_file import SettingsFile
from analytics_ingestion.kit.source_job import Reported, SourceJob
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import (
    GOOGLE_TOKEN_HOST,
    SourceDeclaration,
    google_service_account,
)

# One file per connection: google_sheets_<connection>.json.
SETTINGS = SettingsFile(
    "google_sheets_<connection>",
    ("sheets.googleapis.com", GOOGLE_TOKEN_HOST),
    (google_service_account("the spreadsheets, shared with its email address"),),
)


def _loader(
    config: ClientConfig, _env: Mapping[str, str], connection: str | None
) -> WindowedSource:
    from analytics_ingestion.google_sheets.source import snapshot

    assert connection is not None
    listed = config.sources.connections_of(google_sheets_config.SOURCE)[connection]
    return snapshot(
        connection, tuple(listed.tables.values()), config.reporting_time_zone
    )


def _list_tabs(env: Mapping[str, str], settings: Mapping[str, str]) -> Reported:
    from analytics_ingestion.google_sheets.tabs import list_tabs

    return list_tabs(env, settings)


# A connection's first tab must be found before client.yaml can list it.
TABS = SourceJob(
    name="google_sheets_tabs",
    step="list_tabs",
    description=(
        "List a Google spreadsheet's tabs: each tab's ID, which client.yaml "
        "names a tab by, and its title. Reads no cells, and loads and changes "
        "nothing. Reads with the key of the connection it is given, and "
        "fails when google_sheets_<connection>.json holds no working key or "
        "the spreadsheet is not shared with its service account."
    ),
    settings={
        "connection": (
            "The Google Sheets connection whose service account reads the "
            "spreadsheet: the name under sources.google_sheets."
        ),
        "spreadsheet_id": (
            "The spreadsheet's ID: the part of its URL between /d/ and the next slash."
        ),
    },
    run=_list_tabs,
    reports=("connection", "spreadsheet_id", "tabs"),
    items={"tabs": ("tab_id", "title")},
    max_seconds=120,
)

SOURCE = SourceDeclaration(
    name="google_sheets",
    connector="google_sheets",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=None,
    lists_tables=True,
    job_per_table=True,
    jobs=(TABS,),
)
