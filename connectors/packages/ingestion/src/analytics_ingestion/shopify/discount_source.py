"""Shopify discounts, read by update window (ADR 0058).

``windowed()`` is the source: its manifest, ``TABLES``, and
``kit.windowed.load``. It imports no orchestrator.

* ``discounts`` holds code and automatic discounts with their tags, classes,
  buyers, item lists, countries and metafields. A load reads every discount
  Shopify's ``updated_at`` search puts in its window and merges it on its key
  as Shopify has it now.
* ``discount_codes`` holds every redeem code of the code discounts updated in
  the window, and the codes created in the window of every active or
  scheduled code discount: an app can add codes without changing the
  discount's ``updated_at``. Merged on the code's key.
* ``discount_ids`` is a snapshot of every discount's ID, replaced by each
  load. It prunes ``discounts``: each load of it deletes the discounts, and
  their nested rows, that Shopify no longer has (``kit.prune``). Codes are
  no child of a discount; staging leaves out those whose discount is gone.

Every listing is sorted by creation time, which Shopify's ID order does not
follow, and restarts from the last second read (``extract.listing``); the
rest of a discount's codes are sorted by ID and each page is a new search
after the last ID read. So no read relies on a cursor past Shopify's
25,000-node limit. A discount deleted during the read is left
out. A node that breaks the field contract fails the load, since it means the
API changed.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator, Mapping
from datetime import datetime

import dlt
from dlt.extract.resource import DltResource
from dlt.extract.source import DltSource

from analytics_ingestion.kit.windowed import Table, WindowedSource
from analytics_ingestion.shopify.client import ExecutionLimits, ShopifyClient, Transport
from analytics_ingestion.shopify.discount_model import (
    CODE_COLUMNS,
    CODES_TABLE,
    DISCOUNT_COLUMNS,
    DISCOUNT_NESTED_TABLES,
    DISCOUNTS_TABLE,
    ID_COLUMNS,
    IDS_TABLE,
    TABLE_DESCRIPTIONS,
)
from analytics_ingestion.shopify.discount_parse import (
    discount_identity,
    parse_code,
    parse_discount,
)
from analytics_ingestion.shopify.discount_queries import (
    CODE_DISCOUNTS,
    CODES_AFTER,
    CODES_BEFORE,
    DISCOUNT_IDS,
    DISCOUNTS,
    ITEM_LISTS,
    ITEMS_FOLLOW,
    MARKET_PAGE,
    METAFIELDS_FOLLOW,
    SIDES,
)
from analytics_ingestion.shopify.errors import AccessDenied, SourceError
from analytics_ingestion.shopify.extract import Shop, after_id, listing, next_cursor
from analytics_ingestion.shopify.graphql import follow, page_node, rest
from analytics_ingestion.shopify.jsonvalue import (
    JsonObject,
    as_object,
    gid,
    objects,
    optional_instant,
    required_int,
    required_str,
)
from analytics_ingestion.shopify.pipeline import (
    Row,
    nested_tables,
    table_resource,
)
from analytics_ingestion.shopify.queries import format_instant, search_window
from analytics_ingestion.shopify.settings import credentials_from_env

SOURCE = "shopify_discounts"
REQUIRED_SCOPES = frozenset({"read_discounts"})
# Runaway guards for one load; not a freshness target.
LIMITS = ExecutionLimits(
    max_requests=200_000, max_source_bytes=2 * 1024**3, max_active_seconds=4 * 3600
)
# Code discounts that can still be used, so can still gain codes.
USABLE = "(status:active OR status:scheduled)"

# The manifest: what this source can load, for any orchestrator.
TABLES = (
    Table(
        DISCOUNTS_TABLE,
        ("shop_id", "discount_id"),
        "updated_at",
        TABLE_DESCRIPTIONS[DISCOUNTS_TABLE],
        nested=nested_tables(DISCOUNTS_TABLE, DISCOUNT_NESTED_TABLES),
        prune_scope="shop_id",
    ),
    # The discount's updated_at, or the code's created_at for usable ones.
    Table(
        CODES_TABLE,
        ("shop_id", "code_id"),
        "updated_at",
        TABLE_DESCRIPTIONS[CODES_TABLE],
    ),
    Table(
        IDS_TABLE,
        ("shop_id", "discount_id"),
        None,
        TABLE_DESCRIPTIONS[IDS_TABLE],
        prunes=DISCOUNTS_TABLE,
    ),
)


def windowed(
    transport: Transport | None = None,
    sleeper: Callable[[float], None] = time.sleep,
) -> WindowedSource:
    """Discounts behind the ``kit.windowed`` interface; tests pass a fake
    ``transport``."""

    def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
        credentials = credentials_from_env(env, SOURCE)
        shop = Shop(credentials, REQUIRED_SCOPES, LIMITS, transport, sleeper)
        return discounts(shop, start, end)

    return WindowedSource(SOURCE, TABLES, read)


@dlt.source(name=SOURCE)
def discounts(shop: Shop, start: datetime, end: datetime) -> list[DltResource]:
    window = search_window("updated_at", start, end)
    return [
        table_resource(
            TABLES[0],
            DISCOUNT_COLUMNS,
            _discounts(shop, window),
            DISCOUNT_NESTED_TABLES,
        ),
        table_resource(TABLES[1], CODE_COLUMNS, _codes(shop, window, start, end)),
        table_resource(TABLES[2], ID_COLUMNS, _ids(shop)),
    ]


def _discounts(shop: Shop, window: str) -> Iterator[Row]:
    """Every discount Shopify's search puts in the window, with all of its
    children, parsed."""
    shop_id = shop.shop_id
    for node in listing(shop.client, DISCOUNTS, "discountNodes", window):
        whole = _complete(shop, node)
        if whole is not None:
            yield parse_discount(shop_id, whole)


def _ids(shop: Shop) -> Iterator[Row]:
    """The ID of every discount Shopify has now."""
    shop_id = shop.shop_id
    for node in listing(shop.client, DISCOUNT_IDS, "discountNodes", ""):
        discount_id, _, _ = discount_identity(node)
        yield {"shop_id": shop_id, "discount_id": discount_id}


def _context(shop: Shop, node_id: str, discount: JsonObject) -> JsonObject | None:
    """Only market eligibility is paged. Read one consistent list or fail
    before replacing any stored buyers. A deleted discount has no context."""
    context = as_object(discount.get("context"), "context")
    if required_str(context, "__typename") != "DiscountMarkets":
        return context
    # A filtered list and count could agree even with IDs missing.
    if "read_markets" not in shop.identity.granted:
        raise AccessDenied("Market-restricted discounts require the read_markets scope")
    updated = required_str(discount, "updatedAt")
    expected = required_int(context, "marketsCount")

    def read(cursor: str | None) -> JsonObject | None:
        try:
            data = shop.client.query(
                MARKET_PAGE, {"id": node_id, "after": cursor}, path="discount:markets"
            )
        except AccessDenied as error:
            raise AccessDenied(
                "Shopify denied the discount market read. Check the read_markets scope."
            ) from error
        found = page_node(data, node_id)
        if found is None:
            return None
        current = as_object(found.get("discount"), "discount")
        page = as_object(current.get("context"), "context")
        if (
            required_str(current, "updatedAt") != updated
            or required_str(page, "__typename") != "DiscountMarkets"
            or required_int(page, "marketsCount") != expected
        ):
            raise SourceError("Discount changed during the market read")
        return page

    first = read(None)
    if first is None:
        return None
    markets = rest(first, "markets", read)
    if markets is None:
        return None
    distinct = {required_str(market, "id") for market in markets}
    if len(markets) != expected or len(distinct) != expected:
        raise SourceError("Discount market list is incomplete or has duplicates")
    return {**context, "markets": markets}


def _complete(shop: Shop, node: JsonObject) -> JsonObject | None:
    """Every metafield, market and item of a discount, or None if deleted."""
    client = shop.client
    node_id = required_str(node, "id")
    metafields = follow(
        client, node_id, "metafields", node, METAFIELDS_FOLLOW, "discount:metafields"
    )
    if metafields is None:
        return None
    discount = dict(as_object(node.get("discount"), "discount"))
    context = _context(shop, node_id, discount)
    if context is None:
        return None
    discount["context"] = context
    for side in SIDES:
        if discount.get(side) is None:
            continue
        reduction = dict(as_object(discount[side], side))
        items = dict(as_object(reduction.get("items"), "items"))
        for name in ITEM_LISTS:
            if name not in items:
                continue
            found = follow(
                client,
                node_id,
                name,
                items,
                ITEMS_FOLLOW[(side, name)],
                f"discount:{side}:items:{name}",
                ("discount", side, "items"),
            )
            if found is None:
                return None
            items[name] = found
        reduction["items"] = items
        discount[side] = reduction
    return {**node, "metafields": metafields, "discount": discount}


def _codes(shop: Shop, window: str, start: datetime, end: datetime) -> Iterator[Row]:
    """Every code of a discount updated in the window, then codes created
    since ``start`` for usable discounts created before ``end``. Each listing
    carries a discount's newest codes, so a discount whose codes all fit, or
    whose newest code is older than ``start``, costs no more requests."""
    shop_id = shop.shop_id
    read: set[str] = set()
    for discount_id, node in _code_discounts(shop.client, window):
        read.add(discount_id)
        for page in _pages(shop.client, discount_id, node, newest_first=False):
            yield from (parse_code(shop_id, discount_id, code) for code in page)
    # A code cannot predate its discount. An update after the window, however,
    # does not rule out codes created in it.
    usable = f'{USABLE} created_at:<"{format_instant(end)}"'
    for discount_id, node in _code_discounts(shop.client, usable):
        if discount_id in read:
            continue
        pages = _pages(shop.client, discount_id, node, newest_first=True)
        for code in _recent(pages, start):
            yield parse_code(shop_id, discount_id, code)


def _code_discounts(
    client: ShopifyClient, search: str
) -> Iterator[tuple[str, JsonObject]]:
    for node in listing(client, CODE_DISCOUNTS, "codeDiscountNodes", search):
        yield gid(node.get("id"), "DiscountCodeNode", "discount.id"), node


def _recent(pages: Iterator[list[JsonObject]], start: datetime) -> Iterator[JsonObject]:
    """Finish a fetched page before stopping. If a new code followed an old
    one, ID order cannot tell us when to stop on this discount."""
    seen_old = False
    out_of_order = False
    for page in pages:
        for code in page:
            created = optional_instant(code, "createdAt")
            if created is not None and created < start:
                seen_old = True
                continue
            if seen_old:
                out_of_order = True
            yield code
        if seen_old and not out_of_order:
            return


def _code_page(
    node: JsonObject, *, ascending: bool, at: int | None = None
) -> tuple[list[JsonObject], int | None]:
    """Check the whole page before a reader can stop at the first old code.
    Return the ID for the next search, or None on the last page."""
    discount = as_object(node.get("discount"), "discount")
    page = as_object(discount.get("codes"), "codes")
    codes = objects(page.get("nodes"), "codes")
    more = next_cursor(page, set(), "codes") is not None
    if more and not codes:
        raise SourceError("A page of codes was empty but not the last")
    for code in codes:
        identity = gid(code.get("id"), "DiscountRedeemCode", "code.id")
        number = int(identity.rsplit("/", 1)[-1])
        if at is not None and (number <= at if ascending else number >= at):
            raise SourceError("codes did not come in ID order")
        at = number
    return codes, at if more else None


def _pages(
    client: ShopifyClient, discount_id: str, node: JsonObject, *, newest_first: bool
) -> Iterator[list[JsonObject]]:
    """Use the listing's newest codes unless a full read needs more pages.
    In that case start at the lowest ID so each search moves forward."""
    codes, at = _code_page(node, ascending=False)
    if newest_first or at is None:
        yield codes
    else:
        at = 0
    document = CODES_BEFORE if newest_first else CODES_AFTER
    while at is not None:
        search = f"id:<{at}" if newest_first else after_id(at)
        data = client.query(
            document, {"id": discount_id, "search": search}, path="codes"
        )
        parent = page_node(data, discount_id)
        if parent is None:
            return
        codes, at = _code_page(parent, ascending=not newest_first, at=at)
        yield codes
