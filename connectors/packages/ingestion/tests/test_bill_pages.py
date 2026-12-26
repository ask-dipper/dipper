"""BILL cursor semantics and private transport diagnostics."""

import json
import logging
from collections.abc import Iterator
from pathlib import Path

import pytest
from requests import Request

from analytics_ingestion.bill.api import Gateway
from tests.source_environment import write_settings


def _listing(
    root: Path, monkeypatch: pytest.MonkeyPatch, pages: list[dict[str, object]]
) -> Iterator[dict[str, object]]:
    initial = len(pages)

    def fetch(_self: Gateway, request: Request) -> bytes:
        if request.method == "POST":
            return b'{"sessionId":"test","organizationId":"008Example"}'
        if len(pages) < initial:
            assert request.params == {"page": "next", "max": "100"}
        else:
            assert request.params == {"filters": "vendorId:eq:009Alpha", "max": "100"}
        return json.dumps(pages.pop(0)).encode()

    monkeypatch.setattr(Gateway, "fetch", fetch)
    return Gateway(write_settings(root)).listing("bills", "vendorId:eq:009Alpha")


def test_cursor_carries_filters(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    pages: list[dict[str, object]] = [
        {"results": [{"id": "first"}], "nextPage": "next"},
        {"results": [{"id": "last"}]},
    ]
    assert list(_listing(tmp_path, monkeypatch, pages)) == [
        {"id": "first"},
        {"id": "last"},
    ]


def test_full_page_needs_explicit_end(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    records = [{"id": str(i)} for i in range(100)]
    assert (
        list(_listing(tmp_path, monkeypatch, [{"results": records, "nextPage": None}]))
        == records
    )
    with pytest.raises(ValueError, match="ambiguous"):
        _ = list(_listing(tmp_path, monkeypatch, [{"results": records}]))
    with pytest.raises(ValueError, match="inconsistent"):
        _ = list(
            _listing(
                tmp_path,
                monkeypatch,
                [{"results": records, "nextPage": "next"}, {"results": []}],
            )
        )


def test_header_warnings_do_not_log_private_urls(
    caplog: pytest.LogCaptureFixture,
) -> None:
    from analytics_ingestion.bill.api import private_request

    logger = logging.getLogger("urllib3.connection")
    with private_request():
        logger.warning(
            "Failed to parse headers (url=https://example.invalid/?signed=private)"
        )
    logger.warning("after request")
    assert "after request" in caplog.text
    assert "private" not in caplog.text
