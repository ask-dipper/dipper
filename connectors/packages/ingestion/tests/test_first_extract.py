"""Kill a load after dlt publishes the extract but before saving local state."""

import dataclasses
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from dlt.common.schema import Schema
from dlt.extract.storage import ExtractStorage

from analytics_ingestion.kit.windowed import load, pipeline
from analytics_ingestion.kit.writes import open_writes
from tests.test_windowed import END, START, fake_source, local


def _interrupt(env: dict[str, str], stage: str = "extract") -> None:
    worker = subprocess.run(
        [sys.executable, "-m", "tests.test_first_extract", stage],
        env={**os.environ, **env},
        timeout=40,
        check=False,
    )
    assert worker.returncode == 73


def _interrupt_schema(env: dict[str, str], stage: str) -> None:
    _interrupt(env, "temp" if stage == "temp" else "saved")
    if stage == "cleared":
        _interrupt(env, "before")
        assert not list(Path(env["ANALYTICS_INGESTION_STATE_ROOT"]).rglob("schemas/*"))


@pytest.mark.parametrize("stage", ["temp", "saved", "cleared"])
@pytest.mark.parametrize("restore", [True, False])
def test_windows_after_interrupted_schema_save(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stage: str, restore: bool
) -> None:
    monkeypatch.setenv("RESTORE_FROM_DESTINATION", str(restore))
    env = local(tmp_path)
    _interrupt_schema(env, stage)
    starts = (START, END, END + (END - START))
    for start in starts:
        _ = load(fake_source(), env, (start, start + (END - START)))
        opened = pipeline("fake", env)
        assert opened.schemas.list_schemas() == ["fake"]
        with opened.sql_client() as client:
            assert client.execute_sql(
                'select id, "at" from raw_fake.events order by 2'
            ) == [(1, at) for at in starts if at <= start]


@pytest.mark.parametrize("kind", ["other", "mismatch", "link", "folder"])
def test_unknown_local_schema_retains_first_extract(tmp_path: Path, kind: str) -> None:
    env = local(tmp_path)
    _interrupt(env, "saved")
    opened = pipeline("fake", env)
    file = Path(opened.working_dir) / "schemas" / "fake.schema.json"
    if kind == "other":
        file = file.rename(file.with_name("other.schema.json"))
    elif kind == "mismatch":
        _ = file.write_text("{}")
    elif kind == "link":
        file.symlink_to(file.rename(tmp_path / "linked"))
    else:
        file.unlink()
        file.mkdir()
    with pytest.raises(ValueError, match="schema"):
        _ = open_writes(opened)
    assert file.exists() and opened.has_pending_data


@pytest.mark.parametrize("snapshot", ["not json", "{}"])
def test_changed_or_unreadable_snapshot_retains_first_extract(
    tmp_path: Path, snapshot: str
) -> None:
    env = local(tmp_path)
    _interrupt(env)
    opened = pipeline("fake", env)
    saved = next(tmp_path.rglob(".restore/state.json"))
    _ = saved.write_text(snapshot)
    with pytest.raises(ValueError, match="snapshot"):
        _ = open_writes(opened)
    assert saved.exists() and opened.has_pending_data


@pytest.mark.parametrize("stage", ["before", "after", "deleting"])
def test_first_window_replays_after_extract_commit(tmp_path: Path, stage: str) -> None:
    env = local(tmp_path)
    _interrupt(env)
    opened = pipeline("fake", env)
    assert opened.has_pending_data and not opened.default_schema_name
    _interrupt(env, stage)
    # The fake source appends one event at each window's start.
    for start in (START, END):
        _ = load(fake_source(), env, (start, start + (END - START)))
        assert not opened.has_pending_data
        assert not list(tmp_path.rglob(".retired-first-*"))
        with pipeline("fake", env).sql_client() as client:
            assert client.execute_sql(
                'select id, "at" from raw_fake.events order by 2'
            ) == [(1, at) for at in (START, END) if at <= start]


def test_unmarked_first_extract_recovers_before_saving_selection(
    tmp_path: Path,
) -> None:
    env = local(tmp_path)
    _interrupt(env)
    source = dataclasses.replace(fake_source(), selection=("by_update", False))
    _ = load(source, env, (START, END))
    assert not pipeline("fake", env).has_pending_data


def test_missing_schema_never_aborts_a_normalized_package(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    opened = pipeline("fake", local(tmp_path))
    _ = opened.extract([{"id": 1}], table_name="events")
    _ = opened.normalize()
    pending = opened.list_normalized_load_packages()
    assert pending
    monkeypatch.setattr(opened, "default_schema_name", None)
    with pytest.raises(ValueError, match="cannot safely replay"):
        _ = open_writes(opened)
    assert opened.list_normalized_load_packages() == pending


if __name__ == "__main__":
    publish = ExtractStorage.commit_new_load_package

    def commit_then_stop(storage: ExtractStorage, load_id: str, schema: Schema) -> None:
        publish(storage, load_id, schema)
        os._exit(73)

    stage = sys.argv[1]
    replace = os.replace

    def stop_at_schema_save(src: str, dst: str) -> None:
        target = Path(dst)
        if target.parent.name != "schemas" or not target.name.endswith(".schema.json"):
            replace(src, dst)
            return
        if stage == "saved":
            replace(src, dst)
        os._exit(73)

    rename = Path.rename
    delete = shutil.rmtree

    def stop_at_rename(source: Path, target: Path) -> Path:
        if source.parent.name != "extracted":
            return rename(source, target)
        if stage == "after":
            _ = rename(source, target)
        os._exit(73)

    def stop_during_delete(path: Path, **_kwargs: object) -> None:
        folder = Path(path)
        if (
            folder.name.startswith(".retired-first-")
            or folder.parent.name == "extracted"
        ):
            (folder / ".restore/state.json").unlink()
            os._exit(73)
        delete(folder)

    with pytest.MonkeyPatch.context() as patch:
        if stage == "extract":
            patch.setattr(ExtractStorage, "commit_new_load_package", commit_then_stop)
        elif stage in {"temp", "saved"}:
            patch.setattr(os, "replace", stop_at_schema_save)
        elif stage == "deleting":
            patch.setattr(shutil, "rmtree", stop_during_delete)
        else:
            patch.setattr(Path, "rename", stop_at_rename)
        _ = load(fake_source(), os.environ, (START, END))
