"""Loads keep a bounded local cache of a bucket's immutable Parquet blocks."""

import os
import time
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import duckdb
import pytest
from analytics_client_config import ducklake_cache
from analytics_client_config.ducklake_cache import BucketCache

LAKE = BucketCache(
    "s3://fixture/client/lake/", "http://127.0.0.1:9000", "us-east-1", "fixture-id"
)


@pytest.fixture(autouse=True)
def root(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    root = tmp_path / "cache"
    monkeypatch.setattr(ducklake_cache, "CACHE_ROOT", root)
    return root


def _directory(cache: BucketCache = LAKE) -> Path:
    with duckdb.connect() as conn:
        cache.configure(conn, duckdb.Error)
        row = (
            conn.cursor()
            .execute("select current_setting('cache_httpfs_cache_directory')")
            .fetchone()
        )
    assert row is not None and isinstance(row[0], str)
    return Path(row[0])


def test_new_connections_share_only_the_same_lakes_blocks(root: Path) -> None:
    first = _directory()
    assert first.parent == root and first.is_dir()
    assert _directory() == first
    other = replace(LAKE, uri="s3://fixture/another/lake/")
    third = replace(other, endpoint="http://localhost:9000")
    rotated = replace(third, access_id="rotated")
    assert len({first, *map(_directory, (other, third, rotated))}) == 4
    assert "fixture" not in first.name


@pytest.mark.parametrize(("used", "available", "floor"), [(55, 40, 37), (93, 2, 10)])
def test_cache_budget_never_spends_the_filesystems_reserved_space(
    used: int, available: int, floor: int
) -> None:
    # A 100 GiB disk reserves 5 GiB for root. cache_httpfs counts that as
    # free space, but the unprivileged load cannot spend it.
    gib = 1024**3
    disk = SimpleNamespace(total=100 * gib, used=used * gib, free=available * gib)
    with patch("shutil.disk_usage", return_value=disk), duckdb.connect() as conn:
        LAKE.configure(conn, duckdb.Error)
        row = conn.execute(
            "SELECT current_setting('cache_httpfs_min_disk_bytes_for_cache')"
        ).fetchone()
        assert row == (floor * gib,)


def test_full_cache_makes_room_for_new_loads(
    root: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A rotated key and the current writer share one budget, not one per key.
    cold = _directory() / f"{'a' * 64}-ducklake-deadbeef.parquet-0-8192"
    _ = cold.write_bytes(b"a" * 8192)
    earlier = time.time() - 7200
    os.utime(cold, (earlier, earlier))
    rotated = replace(LAKE, access_id="rotated")
    hot = _directory(rotated) / f"{'b' * 64}-ducklake-feedface-delete.parquet-0-8192"
    _ = hot.write_bytes(b"b" * 8192)
    used = (cold.stat().st_blocks + hot.stat().st_blocks) * 512
    monkeypatch.setattr(ducklake_cache, "CACHE_BYTES", used)

    assert _directory(rotated).parent == root
    assert not cold.exists() and hot.exists()


def test_cache_expires_only_its_own_blocks(root: Path) -> None:
    folder = _directory()
    old = folder / f"{'a' * 64}-ducklake-deadbeef.parquet-0-8"
    unrelated = folder / "notes-ducklake-report.parquet-2026-archive"
    for path in (old, unrelated):
        path.touch()
        os.utime(path, (1, 1))
    new = folder / f"{'b' * 64}-ducklake-feedface.parquet-0-8"
    new.touch()
    other = folder / f"{'c' * 64}-ducklake-aaa.parquet-0-8"
    other.mkdir()
    os.utime(other, (1, 1))
    link = folder / f"{'d' * 64}-ducklake-bbb.parquet-0-8"
    link.symlink_to(unrelated)

    assert _directory().parent == root
    assert not old.exists() and new.exists() and unrelated.exists()
    assert other.is_dir() and link.is_symlink()


def test_unavailable_cache_does_not_prevent_bucket_access(root: Path) -> None:
    _ = root.write_text("not a directory")
    with duckdb.connect() as conn:
        LAKE.configure(conn, duckdb.Error)
        row = conn.execute(
            "select loaded from duckdb_extensions() where extension_name='cache_httpfs'"
        ).fetchone()
        assert row == (False,)
