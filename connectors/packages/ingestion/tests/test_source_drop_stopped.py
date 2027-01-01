"""A drop that stops while it deletes never leaves a day that looks loaded."""

from datetime import timedelta
from pathlib import Path

import dagster as dg
import dlt
import pytest

from analytics_ingestion import source_data
from analytics_ingestion.defs.source_drop import job
from analytics_ingestion.kit import load_record
from analytics_ingestion.kit.drop import DropFailed
from analytics_ingestion.kit.load_record import RawTable, day_read
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.writes import open_writes
from tests.dagster_runs import report
from tests.source_environment import write_environment
from tests.test_kit_coverage import NOON

pytestmark = pytest.mark.usefixtures("release_contract", "staging_owners")

CONFIG = {"ops": {"drop_source": {"config": {"source": "klaviyo"}}}}


def test_a_drop_stopped_while_it_deletes_leaves_no_day_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_environment(monkeypatch, tmp_path, "")
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    where = target(env, "klaviyo")
    writes = open_writes(where.pipeline(where.source, "raw_klaviyo"))
    _ = writes.run(dlt.resource([{"id": 1}], name="rows"))
    record = load_record.open_record(env)
    day = [day_read((NOON, NOON + timedelta(days=1)), {}, "earlier")]
    for source in ("klaviyo", "fairing"):
        _ = record.save_days(RawTable(source, "events"), day)

    def stopped(*_: object) -> None:
        raise DropFailed("stopped")

    with dg.instance_for_test() as instance:
        instance.report_runless_asset_event(
            dg.AssetMaterialization(["raw", "klaviyo", "events"])
        )
        with monkeypatch.context() as patch:
            patch.setattr(source_data, "drop_dataset", stopped)
            with pytest.raises(dg.Failure, match="stopped"):
                _ = job.execute_in_process(run_config=CONFIG, instance=instance)
        assert instance.get_asset_keys() == []
        assert record.tables() == {RawTable("fairing", "events")}
        assert where.root.is_dir()

        again = job.execute_in_process(run_config=CONFIG, instance=instance)
    assert report(again)["datasets"] == ["raw_klaviyo"]
    assert not where.root.exists()
