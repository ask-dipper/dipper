"""List a spreadsheet's tabs (ADR 0068).

client.yaml names a Google Sheets tab by its ID, which a person rarely
knows. ``source_declaration.py`` declares the ``google_sheets_tabs`` job that
asks Google for a spreadsheet's tabs with a connection's key,
``google_sheets_<connection>.json``. It reads no cells.
"""

import re
from collections.abc import Mapping
from dataclasses import asdict

from google.auth.exceptions import GoogleAuthError

from analytics_ingestion.google_sheets import source
from analytics_ingestion.google_sheets.source_declaration import SETTINGS
from analytics_ingestion.kit.source_job import Reported

CONNECTION = re.compile(r"[a-z][a-z0-9_]{0,79}")
SPREADSHEET = re.compile(r"[A-Za-z0-9_-]+")


def _token(env: Mapping[str, str], connection: str) -> str:
    file = SETTINGS.connection(connection)
    try:
        return source.access_token(env, file)
    except (ValueError, GoogleAuthError) as error:
        raise ValueError(
            f"Google Sheets has no working service-account key in "
            f"{file.name}.json: {error}"
        ) from None


def list_tabs(env: Mapping[str, str], settings: Mapping[str, str]) -> Reported:
    """Each tab of ``spreadsheet_id`` by ID and title, read as ``connection``."""
    connection = settings["connection"].strip()
    if not CONNECTION.fullmatch(connection):
        raise ValueError(f"{connection} is not a connection name")
    spreadsheet = settings["spreadsheet_id"].strip()
    if not SPREADSHEET.fullmatch(spreadsheet):
        raise ValueError(f"{spreadsheet} is not a spreadsheet ID")
    tabs = source.tabs_of(_token(env, connection), spreadsheet)
    return {
        "connection": connection,
        "spreadsheet_id": spreadsheet,
        "tabs": [asdict(tab) for tab in tabs],
    }
