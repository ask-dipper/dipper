"""The PayPal POS purchases and account transactions this source keeps.

Amounts are whole numbers of the currency's smallest unit, as PayPal POS sends
them. Card numbers, staff names and comments are not declared, so they never
load.
"""

from analytics_ingestion.kit.rest import TableSpec

PURCHASES = TableSpec(
    name="purchases",
    path="purchases/v2",
    selector="purchases",
    key=("purchase_uuid1",),
    window="timestamp",
    required=("timestamp",),
    description=(
        "PayPal POS purchases, with their items, discounts and payments. A "
        "refund is a purchase of its own, with negative amounts."
    ),
    fields={
        "purchase_uuid1": ("text", "PayPal POS purchase identity; merge key."),
        "timestamp": ("timestamp", "When the purchase was made, UTC."),
        "purchase_number": ("bigint", "The receipt number."),
        "global_purchase_number": (
            "bigint",
            "The receipt number across the merchant's cash registers.",
        ),
        "source": ("text", "Where the purchase was made: POS, WEB_SHOP or SDK."),
        "country": ("text", "The merchant's country, ISO 3166-1 alpha-2."),
        "currency": ("text", "ISO 4217 currency code of the purchase's amounts."),
        "amount": ("bigint", "Total with tax, in minor units; negative in a refund."),
        "vat_amount": ("bigint", "Tax in the total, in minor units."),
        "taxation_type": ("text", "The kind of tax, such as VAT."),
        "taxation_mode": ("text", "Whether the prices include tax, such as INCLUSIVE."),
        "service_charge__amount": (
            "bigint",
            "A charge added to the purchase, such as delivery, in minor units.",
        ),
        "refund": ("bool", "Whether the purchase is a refund."),
        "refunds_purchase_uuid1": ("text", "The purchase a refund gives back."),
        "custom_amount_sale": (
            "bool",
            "Whether the seller typed in one amount instead of choosing products.",
        ),
        "exchange_type": (
            "text",
            (
                "RETURN for the items given back in an exchange; MONEY_IN, "
                "MONEY_OUT or EVEN_OUT for the new ones."
            ),
        ),
        "return_exchange_purchase_uuid": (
            "text",
            "The purchase that holds the items given back in an exchange.",
        ),
        "sale_exchange_purchase_uuid": (
            "text",
            "The purchase that holds the new items of an exchange.",
        ),
        "gps_coordinates__latitude": (
            "decimal",
            "Latitude of the sale, to two decimals, which is about a kilometer.",
        ),
        "gps_coordinates__longitude": (
            "decimal",
            "Longitude of the sale, to two decimals.",
        ),
    },
    lists={
        "products": ("products",),
        "discounts": ("discounts",),
        "payments": ("payments",),
    },
    nested_required={"payments": ("uuid",)},
    nested={
        "products": {
            "type": ("text", "PRODUCT, CUSTOM_AMOUNT or GIFTCARD."),
            "product_uuid": ("text", "The product, if it is in the library."),
            "variant_uuid": ("text", "The variant, if it is in the library."),
            "name": ("text", "The product's name when it was sold."),
            "variant_name": ("text", "The variant's name when it was sold."),
            "sku": ("text", "The variant's SKU."),
            "barcode": ("text", "The variant's barcode."),
            "quantity": ("decimal", "Units sold; negative in a refund."),
            "unit_name": ("text", "The unit the quantity counts, such as kg."),
            "unit_price": ("bigint", "Price of one unit, in minor units."),
            "discount_value": (
                "bigint",
                "Discount on the line, in minor units.",
            ),
            "row_taxable_amount": (
                "bigint",
                "Amount of the line that tax is charged on, in minor units.",
            ),
            "vat_percentage": ("decimal", "Tax rate of the line, in percent."),
        },
        "discounts": {
            "name": ("text", "The discount's name, if any."),
            "percentage": ("decimal", "Percent taken off, for such a discount."),
            "quantity": ("decimal", "Times the discount was given."),
            "value": ("bigint", "Amount taken off, in minor units."),
        },
        "payments": {
            "uuid": ("text", "PayPal POS payment identity."),
            "type": ("text", "How it was paid, such as IZETTLE_CARD or IZETTLE_CASH."),
            "amount": ("bigint", "Amount paid, tip included, in minor units."),
            "gratuity_amount": ("bigint", "Tip in the amount, in minor units."),
            "references__refunds_payment": ("text", "The payment a refund gives back."),
            "attributes__card_type": ("text", "The card's brand, for a card payment."),
        },
    },
)

TRANSACTIONS = TableSpec(
    name="transactions",
    path="https://finance.izettle.com/v2/accounts/liquid/transactions",
    key=(
        "originating_transaction_uuid",
        "originator_transaction_type",
        "timestamp",
    ),
    window="timestamp",
    description=(
        "Money in and out of the merchant's PayPal POS account: payments, their "
        "fees and payouts."
    ),
    fields={
        "originating_transaction_uuid": (
            "text",
            "What the money moved for; the payment, for a payment or its fee.",
        ),
        "originator_transaction_type": (
            "text",
            "The kind of transaction, such as PAYMENT, PAYMENT_FEE or PAYOUT.",
        ),
        "timestamp": (
            "timestamp",
            "When it reached the account, UTC; can be hours after the sale.",
        ),
        "amount": (
            "bigint",
            "Amount in minor units; negative when it left the account, as a fee does.",
        ),
    },
)

SPECS = (PURCHASES, TRANSACTIONS)
