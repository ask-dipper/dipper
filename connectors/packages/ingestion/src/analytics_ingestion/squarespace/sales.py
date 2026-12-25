"""The Squarespace orders and transactions this source keeps, by the time
Squarespace last changed them.

An amount's currency is kept once for each record: a Squarespace site sells
in one. Personal details load as Shopify's do: names, addresses, phone
numbers, notes and checkout form answers, each marked personal in staging.
Answers to a product's own form are not declared, so they never load.
"""

from analytics_ingestion.kit.rest import TableSpec

ORDERS = TableSpec(
    name="orders",
    path="1.0/commerce/orders",
    selector="result",
    key=("id",),
    window="modified_on",
    required=("created_on", "modified_on"),
    description="Squarespace orders, each at its latest state, by change time.",
    fields={
        "id": ("text", "Squarespace order identity; merge key."),
        "order_number": ("text", "The order's number, as the shopper sees it."),
        "created_on": ("timestamp", "When the order was placed, UTC."),
        "modified_on": ("timestamp", "When the order last changed, UTC."),
        "channel": ("text", "Where the order was placed: web or pos."),
        "channel_name": ("text", "The third-party sales channel's name, if any."),
        "external_order_reference": (
            "text",
            "The order's reference in the third-party sales channel, if any.",
        ),
        "customer_id": ("text", "The customer's contact identity, if any."),
        "customer_email": (
            "text",
            (
                "The email address entered at checkout; the customer's current "
                "address on a recurring subscription order."
            ),
        ),
        "testmode": (
            "bool",
            "Whether the order was paid for with a payment method in test mode.",
        ),
        "fulfillment_status": (
            "text",
            "Fulfillment status: PENDING, FULFILLED or CANCELED.",
        ),
        "fulfilled_on": ("timestamp", "When the order was fulfilled, UTC."),
        "payment_state": (
            "text",
            (
                "Payment state, such as PAID, PENDING, FAILED or REFUNDED. A "
                "partly refunded order is REFUNDED too."
            ),
        ),
        "price_tax_interpretation": (
            "text",
            "Whether the prices paid include tax: INCLUSIVE or EXCLUSIVE.",
        ),
        "shipping_option_name": (
            "text",
            "The shipping service chosen at checkout.",
        ),
        "grand_total__currency": (
            "text",
            "ISO 4217 currency code of the order's amounts.",
        ),
        "grand_total__value": ("decimal", "The order's grand total."),
        "subtotal__value": ("decimal", "The order's subtotal."),
        "shipping_total__value": ("decimal", "Shipping charged."),
        "discount_total__value": ("decimal", "Discounts taken off."),
        "tax_total__value": ("decimal", "Tax charged."),
        "refunded_total__value": ("decimal", "Amount refunded so far."),
        "billing_address__first_name": ("text", "First name on the billing address."),
        "billing_address__last_name": ("text", "Last name on the billing address."),
        "billing_address__address1": ("text", "Billing street address."),
        "billing_address__address2": ("text", "Billing apartment, suite or unit."),
        "billing_address__phone": ("text", "Phone number on the billing address."),
        "billing_address__city": ("text", "Billing city."),
        "billing_address__state": ("text", "Billing state or province."),
        "billing_address__postal_code": ("text", "Billing postal code."),
        "billing_address__country_code": (
            "text",
            "Billing country, ISO 3166-1 alpha-2.",
        ),
        "shipping_address__first_name": ("text", "First name on the shipping address."),
        "shipping_address__last_name": ("text", "Last name on the shipping address."),
        "shipping_address__address1": ("text", "Shipping street address."),
        "shipping_address__address2": ("text", "Shipping apartment, suite or unit."),
        "shipping_address__phone": ("text", "Phone number on the shipping address."),
        "shipping_address__city": ("text", "Shipping city."),
        "shipping_address__state": ("text", "Shipping state or province."),
        "shipping_address__postal_code": ("text", "Shipping postal code."),
        "shipping_address__country_code": (
            "text",
            "Shipping country, ISO 3166-1 alpha-2.",
        ),
    },
    lists={
        "line_items": ("lineItems",),
        "discount_lines": ("discountLines",),
        "shipping_lines": ("shippingLines",),
        "fulfillments": ("fulfillments",),
        "form_submission": ("formSubmission",),
        "internal_notes": ("internalNotes",),
    },
    nested_required={"line_items": ("id",)},
    nested={
        "line_items": {
            "id": ("text", "Squarespace line item identity."),
            "line_item_type": ("text", "The kind of product sold."),
            "product_id": ("text", "The product sold."),
            "product_name": ("text", "The product's name when it was sold."),
            "variant_id": ("text", "The variant sold; null for a digital product."),
            "sku": ("text", "The variant's SKU; null for a digital product."),
            "variant_options": (
                "json",
                "The options chosen, such as size, as a JSON list of names and values.",
            ),
            "quantity": ("bigint", "Units bought."),
            "unit_price_paid__value": ("decimal", "Price paid for one unit."),
        },
        "discount_lines": {
            "name": ("text", "The discount's name."),
            "description": ("text", "What the discount gives, in words."),
            "promo_code": ("text", "The promo code the shopper entered, if any."),
            "amount__value": ("decimal", "Amount the discount took off."),
        },
        "shipping_lines": {
            "method": ("text", "The shipping option chosen."),
            "amount__value": ("decimal", "Amount charged for the option."),
        },
        "fulfillments": {
            "ship_date": ("timestamp", "When the shipment left, UTC."),
            "carrier_name": ("text", "The carrier."),
            "service": ("text", "The carrier's level of service."),
            "tracking_number": ("text", "The carrier's tracking number."),
            "tracking_url": ("text", "The carrier's tracking page."),
        },
        "form_submission": {
            "label": ("text", "The checkout form field's name."),
            "value": ("text", "What the shopper entered."),
        },
        "internal_notes": {
            "content": ("text", "The merchant's note on the order."),
        },
    },
)

TRANSACTIONS = TableSpec(
    name="transactions",
    path="1.0/commerce/transactions",
    selector="documents",
    key=("id",),
    window="modified_on",
    required=("created_on", "modified_on"),
    description=(
        "What was paid, refunded and charged in fees for each order or "
        "donation, at its latest state, by change time."
    ),
    fields={
        "id": ("text", "Squarespace transaction document identity; merge key."),
        "sales_order_id": ("text", "The order paid for; null for a donation."),
        "created_on": ("timestamp", "When the document was created, UTC."),
        "modified_on": ("timestamp", "When the document last changed, UTC."),
        "customer_email": (
            "text",
            "The customer's or donor's email address; null when not collected.",
        ),
        "voided": ("bool", "Whether the order was canceled."),
        "payment_gateway_error": (
            "text",
            "Why the payment gateway's details could not be read, if they were not.",
        ),
        "total__currency": (
            "text",
            "ISO 4217 currency code of the document's amounts.",
        ),
        "total__value": ("decimal", "Total of the order or donation."),
        "total_sales__value": (
            "decimal",
            "The sales items' total before discounts; 0 for a donation.",
        ),
        "total_net_sales__value": ("decimal", "Total sales less discounts."),
        "total_net_shipping__value": (
            "decimal",
            "Shipping charged, without shipping discounts or tax.",
        ),
        "total_taxes__value": ("decimal", "Tax charged."),
        "total_net_payment__value": (
            "decimal",
            "The total less refunds and processing fees; 0 for a donation.",
        ),
    },
    # The source moves each payment's refunds and fees to the root.
    lists={
        "payments": ("payments",),
        "refunds": ("refunds",),
        "processing_fees": ("processingFees",),
        "sales_line_items": ("salesLineItems",),
    },
    nested_required={
        "payments": ("id",),
        "refunds": ("payment_id", "id"),
        "processing_fees": ("payment_id", "id"),
        "sales_line_items": ("id",),
    },
    nested={
        "payments": {
            "id": ("text", "Squarespace payment identity."),
            "provider": ("text", "The payment gateway, such as STRIPE."),
            "credit_card_type": ("text", "The card's brand, if known."),
            "gift_card_id": ("text", "The Squarespace gift card used, if any."),
            "external_transaction_id": (
                "text",
                "The payment's identity in the payment gateway.",
            ),
            "paid_on": ("timestamp", "When the payment was made, UTC."),
            "amount__currency": ("text", "ISO 4217 currency code of the payment."),
            "amount__value": ("decimal", "Amount paid."),
            "refunded_amount__value": ("decimal", "Amount of the payment refunded."),
            "net_amount__value": (
                "decimal",
                "The payment's net amount, as Squarespace works it out.",
            ),
        },
        "refunds": {
            "payment_id": ("text", "The payment refunded."),
            "id": ("text", "Squarespace refund identity."),
            "external_transaction_id": (
                "text",
                "The refund's identity in the payment gateway.",
            ),
            "refunded_on": ("timestamp", "When the refund was issued, UTC."),
            "amount__currency": ("text", "ISO 4217 currency code of the refund."),
            "amount__value": ("decimal", "Amount refunded."),
        },
        "processing_fees": {
            "payment_id": ("text", "The payment the fee was charged on."),
            "id": ("text", "Squarespace processing fee identity."),
            "amount__currency": ("text", "ISO 4217 currency code of the fee."),
            "amount__value": ("decimal", "Fee in the payment's currency."),
            "refunded_amount__value": ("decimal", "Amount of the fee refunded."),
            "net_amount__value": (
                "decimal",
                "The fee's net amount, as Squarespace works it out.",
            ),
            "exchange_rate": (
                "decimal",
                "Rate between the gateway's currency and the payment's.",
            ),
            "amount_gateway_currency__currency": (
                "text",
                "ISO 4217 currency code the payment gateway charged the fee in.",
            ),
            "amount_gateway_currency__value": (
                "decimal",
                "Fee in the payment gateway's currency.",
            ),
        },
        "sales_line_items": {
            "id": ("text", "Squarespace sales item identity."),
            "total_sales__value": (
                "decimal",
                "The item's quantity times its unit price.",
            ),
            "discount_amount__value": ("decimal", "Discount on the item."),
            "total_net_sales__value": ("decimal", "The item's sales less discount."),
            "total__value": (
                "decimal",
                "The item's total, as Squarespace works it out.",
            ),
        },
    },
)
