"""``graphql.rest`` reads the rest of a nested connection for every Shopify
source: the page that came with its owner, then each following page.
``extract.nodes`` pages a connection from its first page or a cursor."""

import pytest

from analytics_ingestion.shopify.errors import SourceError
from analytics_ingestion.shopify.extract import nodes
from analytics_ingestion.shopify.graphql import Nested, rest
from analytics_ingestion.shopify.jsonvalue import JsonObject, as_object


def owner(ids: list[str], after: str | None) -> JsonObject:
    """An owner whose ``lines`` page holds ``ids`` and continues at ``after``."""
    return {
        "lines": {
            "nodes": [{"id": each} for each in ids],
            "pageInfo": {"hasNextPage": after is not None, "endCursor": after},
        }
    }


def test_a_page_without_an_explicit_end_fails() -> None:
    truncated: JsonObject = {"lines": {"nodes": [], "pageInfo": {}}}
    with pytest.raises(SourceError, match="Invalid lines pageInfo"):
        _ = rest(owner(["1"], "a"), "lines", lambda _: truncated)


def _page(ids: list[str], after: str | None) -> JsonObject:
    return as_object(owner(ids, after)["lines"], "lines")


def test_nodes_from_a_cursor_fail_if_it_comes_back() -> None:
    with pytest.raises(SourceError, match="Nonadvancing lines cursor"):
        _ = list(nodes(lambda _: _page(["2"], "a"), "lines", "a"))


def test_a_connection_with_its_own_connections_names_its_kind() -> None:
    with pytest.raises(ValueError, match="names its kind"):
        _ = Nested("id", 10, 50, nested={"metafields": Nested("id", 5, 50)})
