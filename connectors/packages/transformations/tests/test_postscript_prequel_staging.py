"""A conflicting version never falls through to an older, sendable subscriber."""

from pathlib import Path

import duckdb
import pytest

from tests.model_build import Staging, build_models, raw_tables, rows

pytestmark = pytest.mark.dbt(
    "+stg_postscript_prequel__dim_subscribers",
    "+stg_postscript_prequel__dim_messages",
    "+stg_postscript_prequel__fct_messages",
    "+stg_postscript_prequel__fct_platform_actions",
)


def test_latest_or_no_match(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    raw = tmp_path / "prequel.duckdb"
    staging = Staging(
        ("postscript_prequel",),
        namespace="prequel",
        raw=raw_tables("postscript_prequel"),
    )
    _ = staging.build(
        monkeypatch,
        raw,
        """
        insert into raw_postscript_prequel.dim_subscribers
            (subscriber_id, do_not_send, _updated_at)
        values ('a', true, '2024-01-02'), ('a', false, '2024-01-01'),
               ('b', false, '2024-01-01'), ('b', true, '2024-01-02');
    """,
    )
    sql = (
        "select subscriber_id, do_not_send from "
        "prequel_staging.stg_postscript_prequel__dim_subscribers order by 1"
    )
    assert rows(raw, sql) == [("a", True), ("b", True)]
    with duckdb.connect(str(raw)) as db:
        _ = db.execute("""
            insert into raw_postscript_prequel.dim_subscribers
                (subscriber_id, do_not_send, _updated_at)
            values ('a', false, '2024-01-02')
        """)
    assert rows(raw, sql) == [("b", True)]
    with pytest.raises(RuntimeError, match="prequel_unambiguous"):
        _ = build_models(raw, namespace="prequel")
