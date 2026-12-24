"""Kill a load after dlt publishes the extract but before saving local state."""

import os
import shutil
import subprocess
import sys
from itertools import product
from pathlib import Path

import pytest
from dlt.common.schema import Schema
from dlt.extract.storage import ExtractStorage

from analytics_ingestion.client_pipes.load import load_pipe
from analytics_ingestion.kit.windowed import load, pipeline
from analytics_ingestion.kit.writes import open_writes
from tests.duckdb_reads import raw_rows
from tests.pipe_fakes import PIPE, FakeApi, commit
from tests.test_pipe_load import (
    INCREMENTAL,
    helpdesk_database,
    helpdesk_environment,
    helpdesk_pipeline,
)
from tests.test_windowed import END, START, fake_source, local


def _interrupt(env: dict[str, str], kind: str, stage: str = "extract") -> None:
    worker = subprocess.run(
        [sys.executable, "-m", "tests.test_first_extract", kind, stage],
        env={**os.environ, **env},
        timeout=40,
        check=False,
    )
    assert worker.returncode == 73


@pytest.mark.parametrize("stage", ["temp", "saved", "cleared"])
@pytest.mark.parametrize("restore", [True, False])
def test_changed_pipe_after_interrupted_schema_save(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stage: str, restore: bool
) -> None:
    monkeypatch.setenv("RESTORE_FROM_DESTINATION", str(restore))
    required = INCREMENTAL.replace(
        "  - name: tickets",
        "  - name: tickets\n    columns: {subject: {data_type: text, nullable: false}}",
    )
    env, repo = helpdesk_environment(tmp_path, required)
    _interrupt_schema(env, "pipe", stage)
    _ = commit(repo, {"pipes/helpdesk.yaml": INCREMENTAL})
    for rows in (4, 5, 6):
        api = FakeApi(rows=rows).install(monkeypatch)
        api.subject_field = "title"
        assert load_pipe(env, "helpdesk")["rows"] == (4 if rows == 4 else 1)
        assert raw_rows(
            helpdesk_database(tmp_path),
            "select id, title from raw_helpdesk.tickets order by id",
        ) == [(i, f"Ticket {i}") for i in range(rows)]
        assert helpdesk_pipeline(env).schemas.list_schemas() == ["helpdesk"]


def _interrupt_schema(env: dict[str, str], kind: str, stage: str) -> None:
    _interrupt(env, kind, "temp" if stage == "temp" else "saved")
    if stage == "cleared":
        _interrupt(env, kind, "before")
        assert not list(Path(env["ANALYTICS_INGESTION_STATE_ROOT"]).rglob("schemas/*"))


@pytest.mark.parametrize("stage", ["temp", "saved", "cleared"])
@pytest.mark.parametrize("restore", [True, False])
def test_windows_after_interrupted_schema_save(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stage: str, restore: bool
) -> None:
    monkeypatch.setenv("RESTORE_FROM_DESTINATION", str(restore))
    env = local(tmp_path)
    _interrupt_schema(env, "window", stage)
    starts = (START, END, END + (END - START))
    for start in starts:
        _ = load(fake_source(), env, (start, start + (END - START)))
        opened = pipeline("fake", env)
        assert opened.schemas.list_schemas() == ["fake"]
        with opened.sql_client() as client:
            assert client.execute_sql(
                'select id, "at" from raw_fake.events order by 2'
            ) == [(1, at) for at in starts if at <= start]


@pytest.mark.parametrize("stage", ["before", "after", "deleting"])
def test_pipe_replays_after_interrupted_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stage: str
) -> None:
    env, _repo = helpdesk_environment(tmp_path, INCREMENTAL)
    _interrupt(env, "pipe")
    _interrupt(env, "pipe", stage)
    for rows, new in [(5, 5), (6, 1)]:
        _ = FakeApi(rows=rows).install(monkeypatch)
        assert load_pipe(env, "helpdesk")["rows"] == new
        assert raw_rows(
            helpdesk_database(tmp_path),
            "select id from raw_helpdesk.tickets order by id",
        ) == [(i,) for i in range(rows)]
        assert not list(tmp_path.rglob(".retired-first-*"))


@pytest.mark.parametrize("kind", ["other", "mismatch", "link", "folder"])
def test_unknown_local_schema_retains_first_extract(tmp_path: Path, kind: str) -> None:
    env = local(tmp_path)
    _interrupt(env, "window", "saved")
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
    _interrupt(env, "window")
    opened = pipeline("fake", env)
    saved = next(tmp_path.rglob(".restore/state.json"))
    _ = saved.write_text(snapshot)
    with pytest.raises(ValueError, match="snapshot"):
        _ = open_writes(opened)
    assert saved.exists() and opened.has_pending_data


@pytest.mark.parametrize("stage", ["before", "after", "deleting"])
def test_first_window_replays_after_extract_commit(tmp_path: Path, stage: str) -> None:
    env = local(tmp_path)
    _interrupt(env, "window")
    opened = pipeline("fake", env)
    assert opened.has_pending_data and not opened.default_schema_name
    _interrupt(env, "window", stage)
    # The fake source appends one event at each window's start.
    for start in (START, END):
        _ = load(fake_source(), env, (start, start + (END - START)))
        assert not opened.has_pending_data
        assert not list(tmp_path.rglob(".retired-first-*"))
        with pipeline("fake", env).sql_client() as client:
            assert client.execute_sql(
                'select id, "at" from raw_fake.events order by 2'
            ) == [(1, at) for at in (START, END) if at <= start]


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


@pytest.mark.parametrize("mode", ["append", "merge", "replace"])
@pytest.mark.parametrize("settings", list(product([False, True], repeat=3)))
def test_pipe_recovers_after_extract_commit(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    mode: str,
    settings: tuple[bool, bool, bool],
) -> None:
    incremental, restore, existing = settings
    monkeypatch.setenv("RESTORE_FROM_DESTINATION", str(restore))
    body = INCREMENTAL if incremental else PIPE
    env, _repo = helpdesk_environment(
        tmp_path,
        body.replace("primary_key: id", f"primary_key: id, write_disposition: {mode}"),
    )
    if existing:
        _ = FakeApi(rows=1).install(monkeypatch)
        _ = load_pipe(env, "helpdesk")
        _ = Path(helpdesk_pipeline(env).working_dir).rename(
            tmp_path / "previous-container"
        )

    _interrupt(env, "pipe")
    opened = helpdesk_pipeline(env)
    assert opened.config.restore_from_destination == restore
    assert opened.has_pending_data
    assert bool(opened.default_schema_name) == (existing and restore)
    api = FakeApi(rows=5).install(monkeypatch)
    _ = load_pipe(env, "helpdesk")
    assert any(r.url == "https://api.example.com/v1/tickets" for r in api.requests)
    assert not opened.has_pending_data
    # Merge and replace converge. Append keeps every read: with no local
    # state only destination restore can resume the cursor. A restored schema
    # also means the pending read is loadable, not a first extract to replay.
    expected = list(range(5))
    if existing and mode == "append" and not (restore and incremental):
        expected.append(0)
        if restore:
            expected.extend(range(3))
    assert raw_rows(
        helpdesk_database(tmp_path), "select id from raw_helpdesk.tickets order by id"
    ) == [(i,) for i in sorted(expected)]


if __name__ == "__main__":
    publish = ExtractStorage.commit_new_load_package

    def commit_then_stop(storage: ExtractStorage, load_id: str, schema: Schema) -> None:
        publish(storage, load_id, schema)
        os._exit(73)

    stage = sys.argv[2]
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
        if sys.argv[1] == "pipe":
            _ = FakeApi(rows=3).install(patch)
            _ = load_pipe(os.environ, "helpdesk")
        else:
            _ = load(fake_source(), os.environ, (START, END))
