"""The Square lists this source keeps.

Amounts are whole numbers of the currency's smallest unit, as Square sends
them. Cards, emails, addresses, notes and ticket names are not declared, so
they never load.
"""

from analytics_ingestion.kit.rest import TableSpec
from analytics_ingestion.kit.schema import Fields

CURRENCY = "ISO 4217 currency code of the {}'s amounts."
FEES: Fields = {
    "effective_at": ("timestamp", "When the fee takes effect, UTC."),
    "type": ("text", "INITIAL, or ADJUSTMENT for a later change."),
    "amount_money__amount": ("bigint", "Fee in minor units; negative when given back."),
    "amount_money__currency": ("text", CURRENCY.format("fee")),
}

LOCATIONS = TableSpec(
    name="locations",
    path="v2/locations",
    selector="locations",
    key=("id",),
    description="The places the seller sells from, active or not.",
    fields={
        "id": ("text", "Square location identity."),
        "name": ("text", "The location's name."),
        "type": ("text", "PHYSICAL or MOBILE."),
        "status": ("text", "ACTIVE or INACTIVE."),
        "timezone": ("text", "The location's time zone."),
        "currency": ("text", "ISO 4217 currency code the location sells in."),
        "created_at": ("timestamp", "When the location was created, UTC."),
    },
)

ORDERS = TableSpec(
    name="orders",
    path="v2/orders/search",
    selector="orders",
    key=("id",),
    window="updated_at",
    required=("location_id", "created_at", "updated_at"),
    description=(
        "Square orders, each at its latest state, by change time. A return can "
        "be an order of its own."
    ),
    fields={
        "id": ("text", "Square order identity; merge key."),
        "location_id": ("text", "The location that sold it."),
        "customer_id": ("text", "The customer, if the seller chose one."),
        "source__name": ("text", "The app the order was made in."),
        "state": ("text", "OPEN, COMPLETED, CANCELED or DRAFT."),
        "created_at": ("timestamp", "When the order was created, UTC."),
        "updated_at": ("timestamp", "When the order last changed, UTC."),
        "closed_at": ("timestamp", "When it was completed or canceled, UTC."),
        "total_money__currency": ("text", CURRENCY.format("order")),
        "total_money__amount": ("bigint", "Total to collect, in minor units."),
        "total_tax_money__amount": ("bigint", "Tax, in minor units."),
        "total_discount_money__amount": ("bigint", "Discounts, in minor units."),
        "total_tip_money__amount": ("bigint", "Tips, in minor units."),
        "total_service_charge_money__amount": (
            "bigint",
            "Service charges, in minor units.",
        ),
        "return_amounts__total_money__amount": (
            "bigint",
            "Total of the items given back in this order, in minor units.",
        ),
        "net_amounts__total_money__amount": (
            "bigint",
            "Total less what this order gives back, in minor units.",
        ),
        "net_amounts__tax_money__amount": (
            "bigint",
            "Tax less what this order gives back, in minor units.",
        ),
        "net_amounts__discount_money__amount": (
            "bigint",
            "Discounts less those on items given back, in minor units.",
        ),
        "net_amounts__tip_money__amount": (
            "bigint",
            "Tips less what this order gives back, in minor units.",
        ),
    },
    # The source moves each return's items to the root.
    lists={
        "line_items": ("line_items",),
        "return_line_items": ("return_line_items",),
    },
    nested_required={"line_items": ("uid",), "return_line_items": ("uid",)},
    nested={
        "line_items": {
            "uid": ("text", "The line's identity within the order."),
            "catalog_object_id": ("text", "The item variation sold, if any."),
            "item_type": ("text", "ITEM, CUSTOM_AMOUNT or GIFT_CARD."),
            "name": ("text", "The item's name when it was sold."),
            "variation_name": ("text", "The variation's name when it was sold."),
            "quantity": ("decimal", "Units sold."),
            "base_price_money__amount": ("bigint", "Price of one, in minor units."),
            "gross_sales_money__amount": (
                "bigint",
                "The line before discounts and tax, in minor units.",
            ),
            "total_discount_money__amount": ("bigint", "Discounts, in minor units."),
            "total_tax_money__amount": ("bigint", "Tax, in minor units."),
            "total_money__amount": ("bigint", "The line's total, in minor units."),
        },
        "return_line_items": {
            "uid": ("text", "The line's identity within the return."),
            "source_order_id": ("text", "The order that sold it, if known."),
            "source_line_item_uid": ("text", "The line that sold it, if known."),
            "catalog_object_id": ("text", "The item variation given back, if any."),
            "name": ("text", "The item's name."),
            "variation_name": ("text", "The variation's name."),
            "quantity": ("decimal", "Units given back."),
            "gross_return_money__amount": (
                "bigint",
                "The line before discounts and tax, in minor units.",
            ),
            "total_discount_money__amount": ("bigint", "Discounts, in minor units."),
            "total_tax_money__amount": ("bigint", "Tax, in minor units."),
            "total_money__amount": ("bigint", "The line's total, in minor units."),
        },
    },
)

PAYMENTS = TableSpec(
    name="payments",
    path="v2/payments",
    selector="payments",
    key=("id",),
    window="updated_at",
    required=("created_at", "updated_at"),
    description="Square payments, each at its latest state, by change time.",
    fields={
        "id": ("text", "Square payment identity; merge key."),
        "order_id": ("text", "The order paid for."),
        "location_id": ("text", "The location that took it."),
        "status": (
            "text",
            "APPROVED, PENDING, COMPLETED, CANCELED or FAILED.",
        ),
        "source_type": ("text", "How it was paid, such as CARD, CASH or WALLET."),
        "application_details__square_product": (
            "text",
            "The Square product that took it, such as SQUARE_POS.",
        ),
        "created_at": ("timestamp", "When the payment was made, UTC."),
        "updated_at": ("timestamp", "When the payment last changed, UTC."),
        "total_money__currency": ("text", CURRENCY.format("payment")),
        "total_money__amount": ("bigint", "Amount paid with the tip, in minor units."),
        "amount_money__amount": ("bigint", "Amount paid before tip, in minor units."),
        "tip_money__amount": ("bigint", "Tip, in minor units."),
        "refunded_money__amount": ("bigint", "Refunded so far, in minor units."),
    },
    lists={"processing_fee": ("processing_fee",)},
    nested={"processing_fee": FEES},
)

REFUNDS = TableSpec(
    name="refunds",
    path="v2/refunds",
    selector="refunds",
    key=("id",),
    window="updated_at",
    required=("created_at", "updated_at"),
    description="Square refunds, each at its latest state, by change time.",
    fields={
        "id": ("text", "Square refund identity; merge key."),
        "payment_id": ("text", "The payment given back."),
        "order_id": ("text", "The order that holds the return."),
        "location_id": ("text", "The location that gave it back."),
        "status": ("text", "PENDING, COMPLETED, REJECTED or FAILED."),
        "created_at": ("timestamp", "When the refund was made, UTC."),
        "updated_at": ("timestamp", "When the refund last changed, UTC."),
        "amount_money__currency": ("text", CURRENCY.format("refund")),
        "amount_money__amount": ("bigint", "Amount given back, in minor units."),
    },
    lists={"processing_fee": ("processing_fee",)},
    nested={"processing_fee": FEES},
)

ITEMS = TableSpec(
    name="items",
    path="v2/catalog/list",
    selector="objects",
    key=("id",),
    description="The items the seller lists now, with their variations.",
    fields={
        "id": ("text", "Square item identity."),
        "updated_at": ("timestamp", "When the item last changed, UTC."),
        "item_data__name": ("text", "The item's name."),
        "item_data__product_type": ("text", "The kind of item, such as REGULAR."),
        "item_data__is_archived": ("bool", "Whether the seller archived it."),
    },
    lists={"variations": ("item_data", "variations")},
    nested_required={"variations": ("id",)},
    nested={
        "variations": {
            "id": ("text", "Square item variation identity."),
            "item_variation_data__name": ("text", "The variation's name."),
            "item_variation_data__sku": ("text", "The variation's SKU."),
            "item_variation_data__upc": ("text", "The variation's barcode."),
            "item_variation_data__price_money__amount": (
                "bigint",
                "Price in minor units; null when it is typed in at the sale.",
            ),
            "item_variation_data__price_money__currency": (
                "text",
                "ISO 4217 currency code of the price.",
            ),
        },
    },
)

SPECS = (LOCATIONS, ORDERS, PAYMENTS, REFUNDS, ITEMS)
