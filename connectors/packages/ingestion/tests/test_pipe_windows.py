"""A pipe's tables load by day, as the toolkit's own do (ADR 0113)."""

import io
import json
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import dagster as dg
import pytest
import requests
from requests.adapters import HTTPAdapter

from analytics_ingestion.client_pipes.check import CheckFailed, check_pipe
from analytics_ingestion.client_pipes.load import LoadFailed
from analytics_ingestion.client_pipes.pipe import parse_pipe
from analytics_ingestion.client_pipes.values import PipeError
from analytics_ingestion.client_pipes.windows import Window, window
from analytics_ingestion.defs.client_pipes import ALL_DAYS, build_definitions, plan
from tests.client_files import client
from tests.duckdb_reads import coverage as covered
from tests.duckdb_reads import raw_file, source_rows
from tests.pipe_fakes import TOKEN, client_repo, commit, load_pipe
from tests.source_environment import write_settings

INCREMENTAL = (
    "{cursor_path: changed, start_param: since, end_param: until, "
    'initial_value: "2026-07-01T00:00:00Z"}'
)
SHOP = f"""
hosts: [api.example.com]
client:
  base_url: https://api.example.com/v1/
  auth: {{type: bearer, token: {{setting: api_token}}}}
  paginator: {{type: single_page}}
resource_defaults: {{primary_key: id}}
resources:
  - name: orders
    endpoint:
      path: orders
      data_selector: data
      incremental: {INCREMENTAL}
  - name: products
    endpoint: {{path: products, data_selector: data}}
"""
NOTES = """
  - name: notes
    endpoint: {path: "orders/{resources.orders.id}/notes", data_selector: data}
"""
LISTED = "pipes:\n  shop:\n    schedule: {refresh: hourly}\n"
JULY = datetime(2026, 7, 1, tzinfo=UTC)
DAY = timedelta(days=1)
Row = dict[str, object]


class Shop:
    """An API whose orders can be asked for by the time they changed."""

    def __init__(self) -> None:
        self.orders: dict[int, Row] = {
            i: {"id": i, "changed": f"2026-07-0{i}T12:00:00Z", "total": i}
            for i in range(1, 7)
        }
        self.products: list[Row] = [{"id": "p1"}, {"id": "p2"}]
        self.asked: list[str] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "Shop":
        def send(
            _: HTTPAdapter,
            request: requests.PreparedRequest,
            *__: object,
            **___: object,
        ) -> requests.Response:
            return self.answer(request)

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def rows(self, path: str, query: dict[str, str]) -> list[Row]:
        if path.endswith("/notes"):
            order = path.split("/")[-2]
            return [{"id": f"n{order}", "order": int(order)}]
        if path.endswith("orders"):
            low, high = query.get("since", ""), query.get("until", "9")
            return [o for o in self.orders.values() if low <= str(o["changed"]) < high]
        return self.products

    def answer(self, request: requests.PreparedRequest) -> requests.Response:
        url = urlsplit(request.url or "")
        self.asked.append(url.path.removeprefix("/v1/"))
        query = {key: found[0] for key, found in parse_qs(url.query).items()}
        response = requests.Response()
        response.request, response.url = request, request.url or ""
        response.status_code = 200
        body = {"data": self.rows(url.path, query)}
        response.raw = io.BytesIO(json.dumps(body).encode())
        return response


@pytest.fixture
def shop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Shop:
    env = write_settings(tmp_path, {"shop": {"api_token": TOKEN}})
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setenv("ANALYTICS_CLIENT_REPO", str(client_repo(tmp_path)))
    return Shop().install(monkeypatch)


def publish(root: Path, text: str = SHOP) -> str:
    return commit(root / "client", {"pipes/shop.yaml": text})


def orders(root: Path) -> list[tuple[object, ...]]:
    return source_rows(
        root, "shop", "select id, total from raw_shop.orders order by id"
    )


def test_the_job_loads_history_reloads_a_day_and_reports_coverage(
    tmp_path: Path, shop: Shop, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = publish(tmp_path)
    loaded = build_definitions(client(monkeypatch, tmp_path, LISTED), os.environ)
    job = loaded.resolve_job_def("pipe_shop_load")

    def run(first: str, last: str) -> None:
        tags = {
            "dagster/asset_partition_range_start": first,
            "dagster/asset_partition_range_end": last,
        }
        assert job.execute_in_process(instance=instance, tags=tags).success

    with dg.instance_for_test() as instance:
        with pytest.raises(dg.Failure, match="start a history load"):
            _ = job.execute_in_process(instance=instance)
        run("2026-07-03", "2026-07-04")
        assert orders(tmp_path) == [(3, 3), (4, 4)]
        # Older days, after newer ones.
        run("2026-07-01", "2026-07-02")
        assert orders(tmp_path) == [(1, 1), (2, 2), (3, 3), (4, 4)]
        # A day again, for a correction the change time doesn't show.
        shop.orders[2]["total"] = 20
        run("2026-07-02", "2026-07-02")
        assert orders(tmp_path) == [(1, 1), (2, 20), (3, 3), (4, 4)]
        key = dg.AssetKey(["raw", "shop", "orders"])
        assert len(instance.get_materialized_partitions(key)) == 4
    assert covered(raw_file(tmp_path, "shop")).keys() == {"shop"}


@pytest.mark.usefixtures("shop")
def test_an_hourly_pipe_reads_its_days_hourly_and_the_rest_once_a_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = publish(tmp_path)
    loaded = build_definitions(client(monkeypatch, tmp_path, LISTED), os.environ)

    settings = {
        schedule.name: schedule.tags["analytics/time-setting"]
        for schedule in loaded.schedules or []
        if isinstance(schedule, dg.ScheduleDefinition)
    }
    assert settings == {
        "pipe_shop_refresh_schedule": "pipes.shop.schedule.at",
        "pipe_shop_daily_audit_schedule": "pipes.shop.schedule.audits.daily.at",
    }


def test_a_table_read_whole_is_replaced(tmp_path: Path, shop: Shop) -> None:
    _ = publish(tmp_path)
    _ = load_pipe(os.environ, "shop")
    shop.products = [{"id": "p3"}]
    _ = load_pipe(os.environ, "shop")

    found = source_rows(tmp_path, "shop", "select id from raw_shop.products")
    assert found == [("p3",)]


def test_a_table_read_through_one_by_day_is_read_by_day_too(
    tmp_path: Path, shop: Shop
) -> None:
    _ = publish(tmp_path, SHOP + NOTES)

    loaded = load_pipe(os.environ, "shop", (JULY + DAY, JULY + 3 * DAY))

    assert (loaded["orders_rows"], loaded["notes_rows"]) == (2, 2)
    assert {"orders/2/notes", "orders/3/notes"} <= set(shop.asked)
    assert "orders/4/notes" not in shop.asked


@pytest.mark.parametrize("value", [2.5, "two"])
def test_a_changed_type_stops_the_load_and_not_the_ones_after(
    tmp_path: Path, shop: Shop, value: object
) -> None:
    _ = publish(tmp_path)
    _ = load_pipe(os.environ, "shop", (JULY, JULY + DAY))
    shop.orders[2]["total"] = value

    with pytest.raises(LoadFailed, match=r"orders\.total holds one type") as failed:
        _ = load_pipe(os.environ, "shop", (JULY, JULY + 2 * DAY))
    # What it says never holds a row's values.
    assert "Offending" not in str(failed.value) + str(failed.value.facts)
    assert orders(tmp_path) == [(1, 1)]

    shop.orders[2]["total"] = 2
    _ = load_pipe(os.environ, "shop", (JULY, JULY + 2 * DAY))
    assert orders(tmp_path) == [(1, 1), (2, 2)]


def test_a_check_finds_a_column_of_two_types_and_a_declared_one_loads(
    tmp_path: Path, shop: Shop
) -> None:
    shop.orders[2]["total"] = 2.5
    with pytest.raises(CheckFailed, match=r"orders\.total holds one type"):
        _ = check_pipe(os.environ, publish(tmp_path), "shop")

    declared = SHOP.replace(
        "- name: orders\n",
        "- name: orders\n    columns: {total: {data_type: decimal}}\n",
    )
    report = check_pipe(os.environ, publish(tmp_path, declared), "shop")

    assert {t.name: t.columns.get("total") for t in report.tables} == {
        "orders": "decimal",
        "products": None,
    }


def test_an_api_with_no_end_is_read_once_for_a_whole_history(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config = client(monkeypatch, tmp_path, LISTED)
    ending = plan(config, parse_pipe("shop", SHOP))
    endless = plan(config, parse_pipe("shop", SHOP.replace("end_param: until, ", "")))

    assert (ending.days_per_run, endless.days_per_run) == (7, ALL_DAYS)
    assert ending.first_day == JULY.date()


def test_a_lag_is_how_many_days_a_run_reads_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config = client(monkeypatch, tmp_path, LISTED)
    lagged = SHOP.replace("cursor_path: changed", "cursor_path: changed, lag: 259200")

    assert plan(config, parse_pipe("shop", SHOP)).rerun_days == 1
    assert plan(config, parse_pipe("shop", lagged)).rerun_days == 3


@pytest.mark.parametrize(
    ("example", "bounds"),
    [
        ("2026-01-01T00:00:00Z", ("2026-07-01T06:00:00Z", "2026-07-01T20:30:00Z")),
        (
            "2026-01-01T00:00:00.000+02:00",
            ("2026-07-01T08:00:00.000+02:00", "2026-07-01T22:30:00.000+02:00"),
        ),
        ("2026-01-01 00:00:00", ("2026-07-01 06:00:00", "2026-07-01 20:30:00")),
        # Dates in the client's own zone, the last one included.
        ("2026-01-01", ("2026-07-01", "2026-07-02")),
        (1767225600, (1782885600, 1782937800)),
        (1767225600000, (1782885600000, 1782937800000)),
    ],
)
def test_bounds_are_written_as_the_api_writes_a_time(
    example: str | int, bounds: tuple[str | int, str | int]
) -> None:
    start = datetime(2026, 7, 1, 6, tzinfo=UTC)
    end = datetime(2026, 7, 1, 20, 30, tzinfo=UTC)

    assert Window("at", example).bounds(start, end, "America/Denver") == bounds


@pytest.mark.parametrize("value", [None, 0, 5, True, "5", "20260101", "2026-13-01"])
def test_a_start_that_is_not_a_time_is_refused(value: object) -> None:
    with pytest.raises(PipeError, match="leaves incremental out and is read whole"):
        _ = window({"cursor_path": "id", "initial_value": value}, "x", params=True)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (("{primary_key: id}", "{}"), "orders needs a primary_key"),
        (("{primary_key: id}", "{write_disposition: append}"), "leave write_disp"),
        (
            ("- name: products", "- name: products\n    write_disposition: append"),
            "appending would add every row again",
        ),
        (("start_param: since, ", ""), "needs start_param"),
        (("cursor_path: changed", "cursor_path: changed, end_value: 1"), "may set"),
        (
            ("{path: products,", "{path: products, params: {a: {type: incremental}},"),
            "not in params",
        ),
        (
            ("{primary_key: id}", "{endpoint: {incremental: {}}, incremental: {}}"),
            "resource_defaults may not",
        ),
        (("- name: products", "- name: products\n    incremental: {}"), "under endpo"),
    ],
)
def test_a_table_that_cannot_be_read_by_day_is_refused(
    change: tuple[str, str], message: str
) -> None:
    assert change[0] in SHOP
    with pytest.raises(PipeError, match=message):
        _ = parse_pipe("shop", SHOP.replace(*change))


def test_a_request_may_name_its_days_in_its_own_text() -> None:
    text = SHOP.replace("start_param: since, end_param: until, ", "").replace(
        "path: orders", 'path: "orders/{incremental.start_value}"'
    )
    (table, _) = parse_pipe("shop", text).tables

    assert (table.field, table.ends) == ("changed", False)
