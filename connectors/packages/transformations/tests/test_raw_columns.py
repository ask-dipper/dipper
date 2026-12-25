"""A toolkit source names its tables; ingestion declares their columns."""

from analytics_transformations.raw_columns import raw_column_problems, toolkit_columns
from tests.problems import messages

OFFERS = "source.analytics_toolkit.veracore.offers"


def _problems(key: str, *columns: str, connections: bool = False) -> str:
    source = {
        "columns": {name: {"name": name} for name in columns},
        "meta": {"connections": True} if connections else {},
    }
    enabled = messages(raw_column_problems({"sources": {key: source}}))
    assert messages(raw_column_problems({"disabled": {key: [source]}})) == enabled
    return enabled


def test_a_table_ingestion_does_not_write_fails() -> None:
    assert "no such raw table" in _problems("source.analytics_toolkit.shop.orders")
    assert not _problems("source.client.shop.orders", "order_id")


def test_a_source_lists_its_columns_only_for_connections() -> None:
    responses = "source.analytics_toolkit.fairing.responses"
    assert not _problems(responses)
    assert "leave its columns out" in _problems(responses, "id")


def test_a_connection_source_lists_every_column_ingestion_writes() -> None:
    names = [name for name in toolkit_columns()[OFFERS] if not name.startswith("_dlt_")]
    assert not _problems(OFFERS, *names, connections=True)
    assert not _problems(OFFERS, *names, "_dlt_id", connections=True)
    assert "offers.old: not written" in _problems(
        OFFERS, *names, "old", connections=True
    )
    assert "offers.id: written by ingestion, not listed" in _problems(
        OFFERS, *(name for name in names if name != "id"), connections=True
    )
