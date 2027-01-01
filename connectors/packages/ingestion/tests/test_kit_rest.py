"""A REST list's table: the row it keeps and the dlt resource it builds."""

from typing import cast

import pytest

from analytics_ingestion.kit.rest import TableSpec, resource

ORDERS = TableSpec(
    name="orders",
    path="v1/orders",
    fields={
        "id": ("bigint", "Order identity."),
        "customer__email": ("text", "The customer's email address."),
        "placed_at": ("timestamp", "When the order was placed."),
        "note": ("text", "The order's note."),
    },
    key=("id",),
    description="Orders by the time they were placed.",
    window="placed_at",
    required=("placed_at",),
)


def test_a_record_that_is_not_an_object_fails() -> None:
    with pytest.raises(ValueError, match="v1/orders returned a record that is not"):
        _ = ORDERS.row(["id", 1])


SHIPMENTS = TableSpec(
    name="shipments",
    path="v1/shipments",
    fields={"id": ("bigint", "Shipment identity.")},
    key=("id",),
    description="Shipments.",
    window="id",
    nested={
        "lines": {"sku": ("text", "SKU."), "qty": ("bigint", "Quantity.")},
        "boxes": {"box_id": ("bigint", "Box identity.")},
    },
    lists={"lines": ("lines",), "boxes": ("readOnly", "boxes")},
    nested_required={"boxes": ("box_id",)},
)


@pytest.mark.parametrize(
    "record",
    [{"id": 1}, {"id": 1, "lines": None, "readOnly": None}],
)
def test_a_missing_nested_list_has_no_child_rows(record: dict[str, object]) -> None:
    assert SHIPMENTS.row(record) == {"id": 1, "lines": [], "boxes": []}


@pytest.mark.parametrize(
    ("record", "path"),
    [
        ({"id": 1, "lines": {}}, "lines"),
        ({"id": 1, "lines": ["not an object"]}, "lines"),
        ({"id": 1, "readOnly": {"boxes": {}}}, "readOnly.boxes"),
        ({"id": 1, "readOnly": []}, "readOnly.boxes"),
    ],
)
def test_a_malformed_nested_list_fails_rather_than_loading_none(
    record: dict[str, object], path: str
) -> None:
    """A merge replaces a parent's children, so a list read as empty would
    delete the ones already loaded."""
    with pytest.raises(ValueError, match=f"v1/shipments returned a malformed {path}"):
        _ = SHIPMENTS.row(record)


def test_nested_tables_are_in_the_manifest_and_the_resource_hints() -> None:
    built = resource(SHIPMENTS, {})

    assert SHIPMENTS.manifest.nested == {
        "shipments__lines": [("sku", "text"), ("qty", "bigint")],
        "shipments__boxes": [("box_id", "bigint")],
    }
    hints = cast(
        dict[str, dict[str, dict[str, dict[str, object]]]], built.get("nested_hints")
    )
    assert set(hints) == {"lines", "boxes"}
    assert hints["boxes"]["columns"]["box_id"]["nullable"] is False
    assert hints["lines"]["columns"]["sku"]["nullable"] is True
    assert "nested_hints" not in resource(ORDERS, {})
