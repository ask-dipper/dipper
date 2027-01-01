"""A person confirms that a source table is really empty (ADR 0103)."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import pytest

from analytics_ingestion.defs import source_table_empty as module
from analytics_ingestion.defs.source_table_empty import OP_NAME, job
from analytics_ingestion.defs.sources import build_definitions
from analytics_ingestion.kit import load_record, review
from analytics_ingestion.kit.load_record import RawTable, day_read
from analytics_ingestion.shopify.client import UrllibTransport
from tests.client_files import client
from tests.discount_fakes import FakeDiscountShop, basic_code, code
from tests.source_environment import write_settings
from tests.test_discount_source import count, run

SOURCE = "shopify_discounts"
CLIENT = """\
    sources:
      shopify_discounts:
        history_start: 2026-09-01
    """
# The shop's one discount and the rows it nests.
HELD = {
    "discounts": 1,
    "discounts__buyers": 1,
    "discounts__classes": 1,
    "discounts__countries": 0,
    "discounts__items": 2,
    "discounts__metafields": 0,
    "discounts__tags": 0,
}


@pytest.fixture
def shop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> FakeDiscountShop:
    """A shop whose one loaded discount is gone, so a listing finds none."""
    shop = FakeDiscountShop()
    shop.add(basic_code(1, products=[1, 2], codes=[code(1)]))
    for name, value in write_settings(tmp_path).items():
        monkeypatch.setenv(name, value)
    _ = run(tmp_path, shop)
    shop.discounts.clear()
    monkeypatch.setattr(UrllibTransport, "post", staticmethod(shop.post))
    return shop


def reload(
    monkeypatch: pytest.MonkeyPatch, root: Path, instance: dg.DagsterInstance
) -> dg.ExecuteInProcessResult:
    """The ordinary load of the listing, as the weekly audit starts it."""
    config = client(monkeypatch, root, CLIENT)
    found = build_definitions(config, write_settings(root), sources=[SOURCE])
    return found.resolve_job_def(f"{SOURCE}_load").execute_in_process(
        instance=instance,
        asset_selection=[dg.AssetKey(["raw", SOURCE, "discount_ids"])],
        raise_on_error=False,
    )


def start(
    instance: dg.DagsterInstance, mode: str, **settings: str
) -> dg.ExecuteInProcessResult:
    config = {"source": SOURCE, "table": "discounts", "mode": mode, **settings}
    return job.execute_in_process(
        instance=instance,
        run_config={"ops": {OP_NAME: {"config": config}}},
        raise_on_error=False,
    )


def problem(result: dg.ExecuteInProcessResult) -> dg.Failure:
    [event] = [e for e in result.all_events if e.is_step_failure]
    failure = event.step_failure_data.user_failure_data
    assert failure is not None
    return dg.Failure(failure.description, failure.metadata, allow_retries=False)


def rows(result: dg.ExecuteInProcessResult) -> object:
    [event] = [e for e in result.all_events if e.is_successful_output]
    return event.step_output_data.metadata["rows"].value


def held(root: Path) -> dict[str, int]:
    return {table: count(root, table) for table in HELD}


def test_an_emptying_stopped_while_it_deletes_leaves_no_day_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, shop: FakeDiscountShop
) -> None:
    assert not shop.discounts
    record = load_record.open_record({})
    discounts = RawTable(SOURCE, "discounts")
    began = datetime(2026, 9, 1, tzinfo=UTC)
    day = day_read((began, began + timedelta(days=1)), {}, "earlier")
    _ = record.save_days(discounts, [day])
    record.finish_import()

    def failing(error: Exception) -> Callable[..., dict[str, int]]:
        def delete(*_: object) -> dict[str, int]:
            raise error

        return delete

    with dg.instance_for_test() as instance:
        _ = reload(monkeypatch, tmp_path, instance)
        preview = start(instance, "preview").run_id
        with monkeypatch.context() as patch:
            # Refused before it deletes: the days stay.
            patch.setattr(module, "delete_emptied", failing(ValueError("refused")))
            assert not start(instance, "apply", preview_run_id=preview).success
            assert list(record.read(discounts).days) == [day.day]
            # Stopped at an unknown point: no day counts as loaded.
            patch.setattr(module, "delete_emptied", failing(RuntimeError("stopped")))
            assert not start(instance, "apply", preview_run_id=preview).success
            assert record.read(discounts).days == {}
        _ = record.save_days(discounts, [day])
        assert start(instance, "apply", preview_run_id=preview).success
    assert list(record.read(discounts).days) == [day.day]


def test_rows_that_came_back_stop_a_confirmed_deletion(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, shop: FakeDiscountShop
) -> None:
    with dg.instance_for_test() as instance:
        _ = reload(monkeypatch, tmp_path, instance)
        preview = start(instance, "preview")
        shop.add(basic_code(2))
        applied = start(instance, "apply", preview_run_id=preview.run_id)

        assert not applied.success
        assert "still lists 1 rows" in str(problem(applied).description)
        assert held(tmp_path) == HELD


@pytest.mark.usefixtures("shop")
def test_an_apply_needs_a_fresh_preview_of_the_same_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with dg.instance_for_test() as instance:
        _ = reload(monkeypatch, tmp_path, instance)
        unapproved = start(instance, "apply")
        assert "Use a successful" in str(problem(unapproved).description)

        preview = start(instance, "preview").run_id
        other = start(instance, "apply", table="discount_codes", preview_run_id=preview)
        assert "lists no keys" in str(problem(other).description)
        renamed = start(instance, "apply", source="klaviyo", preview_run_id=preview)
        assert "turns on no source" in str(problem(renamed).description)

        monkeypatch.setattr(review, "PREVIEW_SECONDS", -1)
        late = start(instance, "apply", preview_run_id=preview)
        assert "older than 15 minutes" in str(problem(late).description)
        assert held(tmp_path) == HELD


def test_a_table_the_source_still_lists_has_nothing_to_confirm(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, shop: FakeDiscountShop
) -> None:
    shop.add(basic_code(1, products=[1, 2], codes=[code(1)]))
    with dg.instance_for_test() as instance:
        assert reload(monkeypatch, tmp_path, instance).success
        assert "still lists 1 rows" in str(
            problem(start(instance, "preview")).description
        )


def test_the_job_never_retries() -> None:
    assert job.tags["dagster/max_retries"] == "0"
