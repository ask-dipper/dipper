"""Project optional order details before applying the raw field allowlist."""

from typing import cast

from analytics_ingestion.extensiv.tables import ORDER_ITEM_REL, ORDERS
from analytics_ingestion.extensiv.values import id_or_none
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.rest import Row


def _allocated(line: Row) -> int | None:
    info = json_object(line.get("readOnly")) or {}
    requested = id_or_none(line.get("qty"))
    allocations = info.get("allocations")
    if (
        info.get("isOrderQtySecondary") is not False
        or requested is None
        or requested < 0
        or requested != id_or_none(info.get("originalPrimaryQty"))
        or not isinstance(allocations, list)
    ):
        return None
    total = 0
    for entry in cast(list[object], allocations):
        qty = id_or_none((json_object(entry) or {}).get("qty"))
        if qty is None or qty < 0:
            return None
        total += qty
    return total if total <= requested else None


def _entries(value: object) -> list[Row]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError("Expected an Extensiv order detail list")
    rows: list[Row] = []
    for item in cast(list[object], value):
        row = json_object(item)
        if row is None:
            raise ValueError("Malformed Extensiv order detail")
        rows.append(row)
    return rows


def with_allocations(item: object) -> object:
    order = json_object(item) or {}
    embedded = json_object(order.get("_embedded"))
    if embedded is None:
        return item
    lines = _entries(embedded.get(ORDER_ITEM_REL))
    return {
        **order,
        "_embedded": {
            **embedded,
            ORDER_ITEM_REL: [
                {**line, "allocated_primary_qty": _allocated(line)} for line in lines
            ],
        },
    }


def order_row(item: object, collect_names: bool) -> Row:
    row = ORDERS.row(with_allocations(item))
    order = json_object(item) or {}
    recipient = json_object(order.get("shipTo")) if collect_names else None
    row["ship_to__name"] = (recipient or {}).get("name")
    row["ship_to__company_name"] = (recipient or {}).get("companyName")
    return row


def with_charges(item: object, collect_labels: bool) -> Row:
    order = json_object(item) or {}
    billing = json_object(order.get("billing"))
    if billing is None and order.get("billing") is not None:
        raise ValueError("Malformed Extensiv billing object")
    charges: list[Row] = []
    for index, charge in enumerate(_entries((billing or {}).get("billingCharges"))):
        details = _entries(charge.get("details"))
        for position, detail in enumerate(details or [{}]):
            charges.append(
                {
                    "warehouseTransactionPriceCalcId": detail.get(
                        "warehouseTransactionPriceCalcId"
                    ),
                    "chargeLabel": detail.get("chargeLabel")
                    if collect_labels
                    else None,
                    "chargePerUnit": detail.get("chargePerUnit"),
                    "numUnits": detail.get("numUnits"),
                    "sku": detail.get("sku"),
                    # Only a sole detail may use the parent amount as a fallback.
                    "chargeAmount": charge.get("subtotal")
                    if len(details) <= 1
                    else None,
                    "chargeIndex": index,
                    "detailIndex": position,
                    "chargeType": charge.get("chargeType"),
                    "subtotal": charge.get("subtotal"),
                }
            )
    return {**order, "charges": charges}
