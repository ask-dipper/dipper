"""The Gumroad products, sales, payouts and subscribers this source keeps.

Sale and product prices are whole numbers of the currency's smallest unit
(cents for most currencies, whole units for zero-decimal currencies such as
JPY), as Gumroad sends them. Payout amounts are decimal strings in whole
currency units. Card details, license keys, postal codes, custom checkout
fields, reviews, affiliate emails and bank/PayPal account details are not
declared, so they never load.
"""

from dlt.common.data_types import TDataType

from analytics_ingestion.kit.rest import TableSpec
from analytics_ingestion.kit.schema import Fields

KEY = ("id",)

_TEXT: TDataType = "text"
_INT: TDataType = "bigint"
_BOOL: TDataType = "bool"
_TIME: TDataType = "timestamp"
_DECIMAL: TDataType = "decimal"
_JSON: TDataType = "json"

PRODUCT_FIELDS: Fields = {
    "id": (_TEXT, "Gumroad product identity; merge key."),
    "name": (_TEXT, "Product name."),
    "custom_permalink": (_TEXT, "Custom URL slug for the product, if set."),
    "short_url": (_TEXT, "Short Gumroad URL for the product."),
    "published": (_BOOL, "Whether the product is published."),
    "deleted": (_BOOL, "Whether the product has been deleted."),
    "price": (_INT, "Base product price in currency minor units."),
    "currency": (_TEXT, "ISO 4217 currency code of the product's price."),
    "customizable_price": (_BOOL, "Whether pay-what-you-want pricing is enabled."),
    "require_shipping": (_BOOL, "Whether shipping information is required."),
    "max_purchase_count": (_INT, "Maximum number of purchases allowed, if capped."),
    "subscription_duration": (
        _TEXT,
        "Subscription billing interval for membership products, if set.",
    ),
    "is_tiered_membership": (
        _BOOL,
        "Whether the product is a tiered membership.",
    ),
    "is_preorder": (_BOOL, "Whether the product is a preorder."),
    "is_in_preorder_state": (
        _BOOL,
        "Whether the preorder has not yet been released.",
    ),
    "release_at": (_TIME, "Preorder release timestamp, UTC, if applicable."),
    "sales_count": (_INT, "Total number of sales for the product."),
    "sales_usd_cents": (_INT, "Total product revenue in USD cents."),
    "taxonomy_id": (_INT, "Numeric Gumroad category identifier."),
    "category": (_TEXT, "Full Gumroad category path."),
    "category_label": (_TEXT, "Human-readable Gumroad category label."),
    "tags": (_JSON, "Tags attached to the product, a JSON list."),
    "recurrences": (
        _JSON,
        "Available subscription durations for tiered memberships, a JSON list.",
    ),
}

SALE_FIELDS: Fields = {
    "id": (_TEXT, "Gumroad sale identity; merge key."),
    "order_id": (_INT, "Numeric Gumroad order identifier."),
    "seller_id": (_TEXT, "Gumroad seller identity."),
    "product_id": (_TEXT, "Gumroad product identity."),
    "product_name": (_TEXT, "Product name at the time of sale."),
    "product_permalink": (_TEXT, "Product URL slug."),
    "purchaser_id": (_TEXT, "Gumroad purchaser account identity, if signed in."),
    "email": (_TEXT, "Buyer email address."),
    "subscription_id": (_TEXT, "Gumroad subscription identity, if recurring."),
    "license_id": (_TEXT, "License identifier issued for the sale, if any."),
    "created_at": (_TIME, "When the sale was created, UTC; the window."),
    "preorder_authorization_time": (
        _TIME,
        "When the preorder was authorized, UTC, for preorder charges.",
    ),
    "cancellation_date": (
        _TIME,
        "When the buyer requested subscription cancellation, UTC.",
    ),
    "subscription_end_date": (
        _TIME,
        "When the subscription ended or is scheduled to end, UTC.",
    ),
    "currency": (_TEXT, "ISO 4217 currency code of the sale."),
    "price": (_INT, "Sale price in currency minor units."),
    "gumroad_fee": (_INT, "Gumroad fee in currency minor units."),
    "tax_cents": (_INT, "Tax amount in currency minor units."),
    "shipping_cents": (_INT, "Shipping amount in currency minor units."),
    "variants_price_cents": (
        _INT,
        "Additional variant price in currency minor units.",
    ),
    "tip_cents": (_INT, "Tip amount in USD minor units, if paid."),
    "processor_fee_cents": (
        _INT,
        "Processor fee in minor units for PayPal or Stripe Connect sales.",
    ),
    "processor_fee_currency": (_TEXT, "ISO 4217 currency code of processor_fee_cents."),
    "amount_refundable_in_currency": (
        _DECIMAL,
        "Remaining refundable amount in the sale currency.",
    ),
    "buyer_presentment__currency": (
        _TEXT,
        "Buyer local currency code when charged in local currency.",
    ),
    "buyer_presentment__price_cents": (
        _INT,
        "Product price charged in buyer local currency minor units.",
    ),
    "buyer_presentment__tip_cents": (
        _INT,
        "Tip charged in buyer local currency minor units.",
    ),
    "buyer_presentment__seller_tax_cents": (
        _INT,
        "Seller-remitted tax in buyer local currency minor units.",
    ),
    "buyer_presentment__gumroad_tax_cents": (
        _INT,
        "Gumroad-remitted tax in buyer local currency minor units.",
    ),
    "tax_label": (
        _TEXT,
        "Tax label such as VAT, GST or Sales tax, when taxable.",
    ),
    "tax_included_in_price": (
        _BOOL,
        "Whether tax was included in the displayed sale price.",
    ),
    "payment_processor": (
        _TEXT,
        "Payment processor such as paypal or stripe_connect, when reported.",
    ),
    "processor_transaction_id": (
        _TEXT,
        "External payment processor transaction identity, when available.",
    ),
    "quantity": (_INT, "Quantity purchased."),
    "paid": (_BOOL, "Whether the sale has been included in a paid payout."),
    "refunded": (_BOOL, "Whether the sale was fully refunded."),
    "partially_refunded": (_BOOL, "Whether the sale was partially refunded."),
    "chargedback": (_BOOL, "Whether the sale received a chargeback."),
    "disputed": (_BOOL, "Whether the sale is or was disputed."),
    "dispute_won": (_BOOL, "Whether the seller won the dispute."),
    "cancelled": (_BOOL, "Whether the associated subscription is cancelled."),
    "ended": (_BOOL, "Whether the associated subscription has ended."),
    "recurring_charge": (
        _BOOL,
        "Whether this sale is a recurring renewal charge.",
    ),
    "is_recurring_billing": (
        _BOOL,
        "Whether the purchased product uses recurring billing.",
    ),
    "access_revoked": (_BOOL, "Whether buyer access has been revoked."),
    "sent_abandoned_cart_email": (
        _BOOL,
        "Whether an abandoned cart email preceded the sale.",
    ),
    "is_product_physical": (_BOOL, "Whether the product is physical."),
    "is_additional_contribution": (
        _BOOL,
        "Whether the buyer paid above the base price.",
    ),
    "discover_fee_charged": (
        _BOOL,
        "Whether Gumroad Discover marketplace fee applied.",
    ),
    "is_gift_sender_purchase": (
        _BOOL,
        "Whether the purchase was sent as a gift.",
    ),
    "is_gift_receiver_purchase": (
        _BOOL,
        "Whether the purchase represents the receiver side of a gift.",
    ),
    "can_contact": (_BOOL, "Whether the buyer opted in to creator emails."),
    "is_following": (_BOOL, "Whether the buyer follows the creator."),
    "license_disabled": (_BOOL, "Whether the issued license is disabled."),
    "license_uses": (_INT, "Recorded uses of the issued license."),
    "product_has_variants": (_BOOL, "Whether the product defines variants."),
    "has_variants": (_BOOL, "Whether variant options were chosen on this sale."),
    "has_custom_fields": (
        _BOOL,
        "Whether checkout custom fields were supplied on this sale.",
    ),
    "subscription_duration": (_TEXT, "Subscription billing interval, if any."),
    "variants": (_JSON, "Chosen product variants as a JSON object."),
    "product_rating": (_DECIMAL, "Rating left by this buyer, if any."),
    "reviews_count": (_INT, "Product review count when read."),
    "average_rating": (_DECIMAL, "Product average rating when read."),
    "referrer": (_TEXT, "HTTP referrer recorded for the purchase."),
    "utm_source": (_TEXT, "UTM source parameter, if present."),
    "utm_medium": (_TEXT, "UTM medium parameter, if present."),
    "utm_campaign": (_TEXT, "UTM campaign parameter, if present."),
    "utm_term": (_TEXT, "UTM term parameter, if present."),
    "utm_content": (_TEXT, "UTM content parameter, if present."),
}

PAYOUT_FIELDS: Fields = {
    "id": (_TEXT, "Gumroad payout identity; merge key."),
    "amount": (_DECIMAL, "Net payout amount in whole currency units."),
    "currency": (_TEXT, "ISO 4217 currency code of the payout."),
    "status": (_TEXT, "Payout status: payable, completed, pending or failed."),
    "created_at": (_TIME, "When the payout was created, UTC; the window."),
    "processed_at": (_TIME, "When the payout was processed, UTC, if completed."),
    "payment_processor": (_TEXT, "Payment processor, such as stripe or paypal."),
}

SUBSCRIBER_FIELDS: Fields = {
    "id": (_TEXT, "Gumroad subscription identity; merge key."),
    "product_id": (_TEXT, "Gumroad product identity."),
    "product_name": (_TEXT, "Product name."),
    "user_id": (_TEXT, "Gumroad subscriber user identity, if signed in."),
    "user_email": (_TEXT, "Email address of the subscriber's Gumroad account."),
    "email": (_TEXT, "Email address associated with the subscription."),
    "status": (
        _TEXT,
        (
            "Subscription status: alive, payment_method_update_required, "
            "pending_cancellation, pending_failure, failed_payment, "
            "fixed_subscription_period_ended or cancelled."
        ),
    ),
    "recurrence": (
        _TEXT,
        (
            "Billing interval: monthly, quarterly, biannually, yearly or "
            "every_two_years."
        ),
    ),
    "charge_occurrence_count": (
        _INT,
        "Number of charges made for this subscription.",
    ),
    "created_at": (_TIME, "When the subscription was created, UTC."),
    "user_requested_cancellation_at": (
        _TIME,
        "When the subscriber requested cancellation, UTC.",
    ),
    "cancelled_at": (_TIME, "When the subscription was cancelled, UTC."),
    "ended_at": (_TIME, "When the subscription ended, UTC."),
    "failed_at": (_TIME, "When the last payment failed, UTC."),
    "free_trial_ends_at": (_TIME, "When the free trial ends, UTC."),
    "purchase_ids": (
        _JSON,
        "Sale identifiers charged under this subscription, a JSON list.",
    ),
}

PRODUCTS = TableSpec(
    name="products",
    path="products",
    selector="products",
    key=KEY,
    description=(
        "Gumroad products for the authenticated seller, read in full and "
        "replaced by each load."
    ),
    fields=PRODUCT_FIELDS,
)

SALES = TableSpec(
    name="sales",
    path="sales",
    selector="sales",
    key=KEY,
    window="created_at",
    required=("created_at",),
    description=(
        "Gumroad sales by creation time, merged on id so late refunds, "
        "disputes and subscription changes update on reread."
    ),
    fields=SALE_FIELDS,
)

PAYOUTS = TableSpec(
    name="payouts",
    path="payouts",
    selector="payouts",
    key=KEY,
    window="created_at",
    required=("created_at",),
    description=(
        "Gumroad payouts (excluding upcoming unpaid balance) by creation "
        "time, merged on id so status and processed_at update on reread."
    ),
    fields=PAYOUT_FIELDS,
)

SUBSCRIBERS = TableSpec(
    name="subscribers",
    path="products/{product_id}/subscribers",
    selector="subscribers",
    key=KEY,
    description=(
        "Gumroad membership subscribers across every product, read in full "
        "and replaced by each load."
    ),
    fields=SUBSCRIBER_FIELDS,
)

SPECS = (PRODUCTS, SALES, PAYOUTS, SUBSCRIBERS)
