"""BILL provider fixtures; no account, no sockets."""

import json
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
import requests
from analytics_client_config.sources.bill import Bill
from dlt.pipeline.exceptions import PipelineStepFailed
from openpyxl import Workbook
from requests.adapters import HTTPAdapter

from analytics_ingestion.bill.api import Gateway
from analytics_ingestion.bill.source import Selection, windowed
from analytics_ingestion.bill.worksheet import extract
from analytics_ingestion.kit.windowed import load
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings

WINDOW = (datetime(2026, 1, 1, tzinfo=UTC), datetime(2026, 1, 2, tzinfo=UTC))
ORIGIN = "https://gateway.prod.bill.com"
LINK = ORIGIN + "/download?private=sensitive"
DEFAULT = Bill("009Alpha", None, None, WINDOW[0].date())
OPT_IN = Bill("009Alpha", "Sheet", None, WINDOW[0].date())


def workbook(*entries: str) -> bytes:
    output = BytesIO()
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    for value in entries:
        sheet.append([value])
    book.save(output)
    return output.getvalue()


class Provider:
    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.document: dict[str, object] = {
            "id": "00hExample",
            "name": "sensitive.xlsx",
            "scanStatus": "CLEAN",
            "downloadLink": LINK,
        }
        self.file = workbook("a", "b")
        self.paths: list[str] = []
        self.status = 200
        self.truncated = False
        self.scope = True
        self.interval = (
            'updatedTime:gte:"2026-01-01T00:00:00.000Z",'
            'updatedTime:lt:"2026-01-02T00:00:00.000Z"'
        )
        self.continuation: dict[str, object] | None = None
        self.vendors: dict[str, object] = {
            "results": [{"id": "009Alpha", "email": "sensitive"}]
        }

        def send(
            _adapter: HTTPAdapter, request: requests.PreparedRequest, **_kwargs: object
        ) -> requests.Response:
            return self.answer(request)

        monkeypatch.setattr(HTTPAdapter, "send", send)

    def answer(self, request: requests.PreparedRequest) -> requests.Response:
        url = urlsplit(request.url or "")
        assert url.netloc == "gateway.prod.bill.com"
        path = url.path.removeprefix("/connect/v3/")
        self.paths.append(path)
        query = parse_qs(url.query)
        if path != "login":
            assert request.headers["sessionId"] == "fixture-session"
        if "page" in query:
            assert query == {"page": ["next"], "max": ["100"]}
        elif path == "vendors":
            assert query.get("filters") == (["id:eq:009Alpha"] if self.scope else None)
        elif path == "bills":
            assert query["filters"] == [
                ("vendorId:eq:009Alpha," if self.scope else "") + self.interval
            ]
        if path == "login":
            assert request.method == "POST"
            assert isinstance(request.body, bytes)
            assert json.loads(request.body) == {
                "devKey": "fixture-key",
                "organizationId": "008Example",
                "username": "fixture@example.invalid",
                "password": "fixture-password",
            }
        if path == "/download":
            assert "devKey" not in request.headers
        response = requests.Response()
        response.status_code = self.status if path == "/download" else 200
        response.headers["Location"] = "https://sensitive.invalid"
        response.reason = "sensitive"
        payload = (
            self.file
            if path == "/download"
            else json.dumps(self.page(path, "page" in query)).encode()
        )
        response.raw = BytesIO(payload)
        response.headers["Content-Length"] = str(
            len(payload) + int(path == "/download" and self.truncated)
        )
        return response

    def page(self, path: str, second: bool) -> object:
        if path == "login":
            return {"sessionId": "fixture-session", "organizationId": "008Example"}
        if path == "vendors":
            return self.vendors
        if path == "bills":
            if second:
                return {"results": [self.continuation]}
            return {
                "nextPage": "next" if self.continuation else None,
                "results": [
                    {
                        "id": "00nExample",
                        "vendorId": "009Alpha",
                        "amount": 12.34,
                        "updatedTime": "2026-01-01T00:00:00.000Z",
                        "dueDate": "2026-01-10",
                        "description": "sensitive",
                    }
                ],
            }
        assert path == "documents/bills/00nExample"
        if second:
            return {"results": [self.document]}
        return {
            "results": [{"id": "00hOther", "name": "sensitive.pdf"}],
            "nextPage": "next",
        }


def test_default_is_metadata_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    report = load(windowed(DEFAULT), write_settings(tmp_path), WINDOW)
    assert report["attachments_rows"] == 2
    assert "/download" not in provider.paths
    for table in ("vendors", "bills", "attachments", "worksheet_rows"):
        assert "sensitive" not in str(
            source_rows(tmp_path, "bill", f"select * from raw_bill.{table}")
        )


def test_shorter_replay_and_failed_replacement(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    env = write_settings(tmp_path)
    source = windowed(OPT_IN)
    _ = load(source, env, WINDOW)
    provider.file = workbook("new")
    _ = load(source, env, WINDOW)
    provider.file = b"sensitive"
    with pytest.raises(PipelineStepFailed, match="worksheet") as failed:
        _ = load(source, env, WINDOW)
    assert "sensitive" not in str(failed.value)
    provider.file = workbook("must not replace")
    provider.continuation = {
        "id": "00nBad",
        "vendorId": "009Alpha",
        "updatedTime": "2026-01-02T00:00:00Z",
    }
    with pytest.raises(PipelineStepFailed, match="out-of-window"):
        _ = load(source, env, WINDOW)
    assert source_rows(tmp_path, "bill", "select count(*) from raw_bill.bills") == [
        (1,)
    ]
    assert source_rows(
        tmp_path,
        "bill",
        "select vendor_id,bill_id,document_id,row_number,cells_json "
        "from raw_bill.worksheet_rows",
    ) == [("009Alpha", "00nExample", "00hExample", 1, '["new"]')]


@pytest.mark.parametrize(
    "url",
    [
        "https://gateway.prod.bill.com@else.invalid/a",
        ORIGIN + ".invalid/a",
        "http://gateway.prod.bill.com/a",
        "/a",
    ],
)
def test_never_sends_a_session_elsewhere(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    provider = Provider(monkeypatch)
    provider.document["downloadLink"] = url
    with pytest.raises(ValueError, match="origin"):
        _ = Selection(Gateway(write_settings(tmp_path)), OPT_IN, WINDOW).window_rows
    assert provider.paths[-1] == "documents/bills/00nExample"


@pytest.mark.parametrize("status", [206, 302, 401, 429, 503])
def test_refused_download_never_echoes_credentials(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    status: int,
    caplog: pytest.LogCaptureFixture,
) -> None:
    provider = Provider(monkeypatch)
    provider.status = status

    def no_wait(_delay: float) -> None:
        pass

    monkeypatch.setattr("analytics_ingestion.bill.api.time.sleep", no_wait)
    with pytest.raises(ValueError, match="request failed") as failure:
        _ = Selection(Gateway(write_settings(tmp_path)), OPT_IN, WINDOW).window_rows
    assert provider.paths.count("/download") == (3 if status in (429, 503) else 1)
    assert failure.value.__context__ is None
    for private in ("sensitive", "fixture-key", "fixture-session", "fixture-password"):
        assert private not in str(failure.value) + caplog.text


def test_incomplete_download_is_not_a_success(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    provider.truncated = True
    with pytest.raises(ValueError, match="incomplete"):
        _ = Selection(Gateway(write_settings(tmp_path)), OPT_IN, WINDOW).window_rows


@pytest.mark.parametrize(
    "page",
    [
        {},
        {"results": None},
        {"results": []},
        {"results": [{"id": "009Else"}]},
        {"results": [{"id": "009Alpha"}], "nextPage": "next"},
        {"results": [{"id": "009Alpha"}], "nextPage": False},
    ],
)
def test_bad_listing_stops_before_document_reads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, page: dict[str, object]
) -> None:
    provider = Provider(monkeypatch)
    provider.vendors = page
    with pytest.raises(ValueError, match="BILL"):
        _ = Selection(Gateway(write_settings(tmp_path)), OPT_IN, WINDOW).window_rows
    assert "bills" not in provider.paths


@pytest.mark.parametrize(
    ("key", "value"), [("id", "0duPending"), ("scanStatus", "IN_QUEUE"), ("name", "")]
)
def test_pending_or_ambiguous_document_fails_before_download(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, key: str, value: str
) -> None:
    provider = Provider(monkeypatch)
    provider.document[key] = value
    with pytest.raises(ValueError, match="BILL"):
        _ = Selection(Gateway(write_settings(tmp_path)), OPT_IN, WINDOW).window_rows
    assert "/download" not in provider.paths


def test_explicit_all_still_filters_bill_updates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    provider.scope = False
    _ = Selection(
        Gateway(write_settings(tmp_path)),
        Bill("ALL", None, None, WINDOW[0].date()),
        WINDOW,
    ).window_rows
    assert provider.paths.count("vendors") == 1


def test_worksheet_selection_and_archive_limits() -> None:
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("xl/workbook.xml", b" " * 500000)
    for data, title in (
        (output.getvalue(), "Sheet"),
        (workbook(), "Sheet"),
        (workbook("=1+1"), "Sheet"),
        (workbook("value"), "Other"),
    ):
        with pytest.raises(ValueError, match="worksheet"):
            _ = extract(data, title)
