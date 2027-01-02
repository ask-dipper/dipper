"""Northbeam exports one window of days, waits for the export, reads its CSV
files and replaces every row of each day it read."""

import csv
import io
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol, cast
from urllib.parse import urlsplit

import pytest
import requests
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.northbeam import source as northbeam
from analytics_ingestion.northbeam.source import CSV_FIELDS, windowed
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings

API = "api.northbeam.io"
FILES = "storage.googleapis.com"
ZONE = "America/Los_Angeles"
# 2026-11-01 and 2026-11-02 in Los Angeles.
START = datetime(2026, 11, 1, 7, tzinfo=UTC)
END = datetime(2026, 11, 3, 8, tzinfo=UTC)
MODELS = [
    {"id": "last_touch", "name": "Last touch"},
    {"id": "northbeam_custom__va", "name": "Clicks + Modeled Views"},
]
Row = dict[str, str]


def sale(day: str, ad_id: str = "a1", **values: str) -> Row:
    row = dict.fromkeys(CSV_FIELDS, "")
    return (
        row
        | {
            "date": day,
            "campaign_name": "Holiday",
            "campaign_id": "c1",
            "adset_name": "Prospecting",
            "adset_id": "s1",
            "ad_name": "Video",
            "ad_id": ad_id,
            "kind": "",
            "platform": "fb",
            "status": "Active",
            "accounting_mode": "Accrual performance",
            "attribution_model": "Last touch",
            "attribution_window": "1",
            "spend": "2004.4100000000003",
            "transactions": "1.5",
            "revenue": "",
        }
        | values
    )


@dataclass
class FakeNorthbeam:
    """Northbeam's export API and the storage its files are served from.
    Each export finishes after ``pending`` polls with ``status`` and links
    to one file per entry of ``files``."""

    files: list[list[Row]]
    status: object = "SUCCESS"
    file_status: int = 200
    transport_error: bool = False
    poll_error: bool = False
    folder: str = "private"
    signature: str = "secret"
    export_id: str = "export-1"
    pending: int = 1
    line_end: str = "\n"
    # An answer Northbeam refuses an export with, such as a 422.
    refused: tuple[int, str] | None = None
    header: list[str] = field(default_factory=lambda: list(CSV_FIELDS))
    asked: list[requests.PreparedRequest] = field(
        default_factory=list[requests.PreparedRequest]
    )

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "FakeNorthbeam":
        def send(
            _: HTTPAdapter, request: requests.PreparedRequest, **__: object
        ) -> requests.Response:
            self.asked.append(request)
            if self.poll_error and "/data-export/result/" in (request.url or ""):
                raise requests.RequestException(f"Failed poll: {request.url}")
            response = requests.Response()
            response.status_code = 200
            if urlsplit(request.url or "").hostname == FILES:
                if self.transport_error:
                    raise requests.RequestException(f"Failed download: {request.url}")
                response.status_code = self.file_status
            if self.refused and (request.url or "").endswith("/data-export"):
                response.status_code = self.refused[0]
            response.request = request
            response.url = request.url or ""
            response.raw = io.BytesIO(self.answer(request).encode())
            return response

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        url = urlsplit(request.url or "")
        if url.hostname == FILES:
            return self.csv(int(url.path.rsplit("-", 1)[1].removesuffix(".csv")))
        assert url.hostname == API
        path = url.path.removeprefix("/v1/exports/")
        if path == "breakdowns":
            return json.dumps(
                [
                    {"key": f"{name} (Northbeam)", "values": ["Paid"]}
                    for name in ("Category", "Platform", "Revenue Source", "Targeting")
                ]
            )
        if path == "attribution-models":
            return json.dumps({"attribution_models": MODELS})
        if path == "data-export" and self.refused:
            return self.refused[1]
        if path == "data-export":
            return json.dumps({"id": self.export_id})
        assert path == f"data-export/result/{self.export_id}"
        if self.pending > 0:
            self.pending -= 1
            return json.dumps({"status": "PENDING", "result": []})
        links = [
            f"https://{FILES}/{self.folder}/sales-{n}.csv?X-Goog-Signature={self.signature}"
            for n in range(len(self.files))
        ]
        return json.dumps({"status": self.status, "result": links})

    def csv(self, n: int) -> str:
        out = io.StringIO()
        writer = csv.writer(out, lineterminator=self.line_end)
        writer.writerow(self.header)
        for row in self.files[n]:
            writer.writerow([row[name] for name in self.header])
        return out.getvalue()

    def to(self, host: str) -> list[requests.PreparedRequest]:
        return [r for r in self.asked if urlsplit(r.url or "").hostname == host]

    def body(self) -> dict[str, object]:
        [found] = self.bodies()
        return found

    def bodies(self) -> list[dict[str, object]]:
        created = [r for r in self.asked if (r.url or "").endswith("/data-export")]
        found: list[dict[str, object]] = []
        for request in created:
            body = cast(object, json.loads(cast(bytes, request.body)))
            assert isinstance(body, dict)
            found.append(cast(dict[str, object], body))
        return found


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(northbeam, "POLL_SECONDS", 0.0)


class Fake(Protocol):
    def __call__(
        self,
        files: list[list[Row]],
        status: str = "SUCCESS",
        header: list[str] | None = None,
    ) -> FakeNorthbeam: ...


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> Fake:
    def install(
        files: list[list[Row]],
        status: str = "SUCCESS",
        header: list[str] | None = None,
    ) -> FakeNorthbeam:
        found = FakeNorthbeam(files, status, header=header or list(CSV_FIELDS))
        return found.install(monkeypatch)

    return install


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "northbeam", sql)


SOURCE = windowed(ZONE)


def test_a_refused_export_names_northbeams_reason(tmp_path: Path, fake: Fake) -> None:
    northbeam_api = fake([[]])
    reason = '{"detail": "attribution_windows must be one of 1, 3, 7"}'
    northbeam_api.refused = (422, reason)

    with pytest.raises(Exception, match="HTTP 422.*must be one of 1, 3, 7"):
        _ = load(SOURCE, write_settings(tmp_path), (START, END), ["sales"])


def test_each_model_mode_and_window_is_its_own_row(tmp_path: Path, fake: Fake) -> None:
    cash = {"accounting_mode": "Cash snapshot", "attribution_window": "lifetime"}
    _ = fake(
        [
            [
                sale("2026-11-01"),
                sale("2026-11-01", attribution_window="7"),
                sale("2026-11-01", attribution_window="infinity"),
                sale("2026-11-01", attribution_model="Clicks + Modeled Views"),
                sale("2026-11-01", **cash),
            ]
        ]
    )

    report = load(SOURCE, write_settings(tmp_path), (START, END), ["sales"])

    assert report["sales_rows"] == 5
    assert rows(
        tmp_path,
        "select attribution_model_id, accounting_mode, attribution_window "
        "from raw_northbeam.sales order by all",
    ) == [
        ("last_touch", "Accrual performance", "1"),
        ("last_touch", "Accrual performance", "7"),
        ("last_touch", "Accrual performance", "lifetime"),
        ("last_touch", "Cash snapshot", "lifetime"),
        ("northbeam_custom__va", "Accrual performance", "1"),
    ]


def test_a_changed_header_fails_the_load_without_the_signed_query(
    tmp_path: Path, fake: Fake
) -> None:
    header = [name for name in CSV_FIELDS if name != "revenue"] + ["rev"]
    _ = fake([[]], header=header)

    with pytest.raises(Exception, match="sales-0.csv has columns") as failed:
        _ = load(SOURCE, write_settings(tmp_path), (START, END), ["sales"])

    assert "X-Goog-Signature" not in str(failed.value)
    assert "missing: revenue" in str(failed.value)


def test_a_row_outside_the_window_fails_the_load(tmp_path: Path, fake: Fake) -> None:
    _ = fake([[sale("2026-11-03")]])

    with pytest.raises(Exception, match="outside 2026-11-01 to 2026-11-02"):
        _ = load(SOURCE, write_settings(tmp_path), (START, END), ["sales"])


def test_a_failed_export_fails_the_load(tmp_path: Path, fake: Fake) -> None:
    _ = fake([[]], status="ERROR")

    with pytest.raises(Exception, match="export-1 ended ERROR"):
        _ = load(SOURCE, write_settings(tmp_path), (START, END), ["sales"])


def test_a_name_keeps_its_line_breaks(tmp_path: Path, fake: Fake) -> None:
    names = ["Two\nlines", "Carriage\r\nreturn", "Separator\u2028in\x85text"]
    _ = fake([[sale("2026-11-01", f"a{n}", ad_name=v) for n, v in enumerate(names)]])

    _ = load(SOURCE, write_settings(tmp_path), (START, END))

    found = rows(tmp_path, "select ad_name from raw_northbeam.sales order by ad_id")
    assert found == [(name,) for name in names]


def test_a_file_with_windows_line_ends_reads_every_row(
    tmp_path: Path, fake: Fake
) -> None:
    # Enough rows that iter_lines, reading 512 bytes at a time, parts some line ends.
    expected = 1500
    sales = [
        sale("2026-11-01", f"a{n}", ad_name="x" * (n % 7)) for n in range(expected)
    ]
    northbeam_api = fake([sales])
    northbeam_api.line_end = "\r\n"

    report = load(SOURCE, write_settings(tmp_path), (START, END))

    assert report["sales_rows"] == expected
