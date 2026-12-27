"""A tab can require evidence of data before replacing the last good read."""

from pathlib import Path

import pytest
from analytics_client_config.sources.google_sheets import SheetTab
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.google_sheets import source
from analytics_ingestion.kit.windowed import load
from tests.conftest import ThrottledAdapter
from tests.google_sheets_fakes import (
    WINDOW,
    ZONE,
    FakeSheets,
    FakeTab,
    Values,
    environment,
    rows,
)
from tests.source_environment import SHEETS_CONNECTION

HEADER: list[object] = ["Price", "Product #"]
LINE: list[object] = ["12.00", "001"]
NOTICE: list[object] = ["Instructions", "not a product"]


@pytest.mark.parametrize("daily", [False, True])
def test_a_cleared_tab_does_not_replace_the_last_good_read(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
    daily: bool,
) -> None:
    """A column named before aliases protects both replacements and daily copies."""
    tab = SheetTab(
        "prices",
        "sheet-1",
        3,
        daily_snapshots=daily,
        header_row=2,
        data_start_row=4,
        header_aliases={"Product #": "id"},
        required_column="Product #",
    )
    data = FakeTab("Price list", [[], HEADER, NOTICE, LINE])
    _ = FakeSheets({("sheet-1", 3): data}).install(throttled_adapter, monkeypatch)
    env = environment(tmp_path)
    sheets = source.snapshot(SHEETS_CONNECTION, [tab], ZONE)
    query = "select id, price from raw_google_sheets_catalog.prices order by id"
    _ = load(sheets, env, WINDOW)
    assert rows(tmp_path, query) == [("001", "12.00")]

    refused: list[Values] = [
        [],
        [[], HEADER],
        [[], HEADER, NOTICE],
        [[], HEADER, NOTICE, ["9.00"], ["1", None], ["", "  "]],
        [[], HEADER, NOTICE, ["10", "#REF!"]],
        [[], HEADER, NOTICE, ["", "#N/A"], ["9", " #ERROR! "], ["2", "#DIV/0!"]],
        [[], ["Price", "id"], NOTICE, ["10", "wrong column"]],
    ]
    for values in refused:
        data.values = values
        with pytest.raises(PipelineStepFailed, match="prices.*Product #"):
            _ = load(sheets, env, WINDOW)
        assert rows(tmp_path, query) == [("001", "12.00")]

    # Require just one value. Zero counts; rows without an ID are still data.
    data.values = [[], HEADER, NOTICE, ["5"], ["8", 0], ["6", "#123"]]
    _ = load(sheets, env, WINDOW)
    assert rows(tmp_path, query) == [("#123", "6"), ("0", "8"), (None, "5")]
