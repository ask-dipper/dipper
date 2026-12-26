"""The Squarespace lists this source reads in full on each load: the catalog,
its stock, and the site's contacts and discounts.

A contact's default shipping address loads with it; the rest of the address
book takes a request for each contact, so it is not read. Product images load
as addresses, never as files. Search settings are not declared, so they never
load.
"""

from analytics_ingestion.kit.rest import TableSpec

PRODUCTS = TableSpec(
    name="products",
    path="v2/commerce/products",
    selector="products",
    key=("id",),
    description="Squarespace products of every kind, with their variants and images.",
    fields={
        "id": ("text", "Squarespace product identity."),
        "type": ("text", "PHYSICAL, SERVICE, GIFT_CARD or DIGITAL."),
        "store_page_id": ("text", "The store page the product is on."),
        "name": ("text", "The product's name."),
        "description": ("text", "The product's description, as HTML."),
        "url": ("text", "The product's page."),
        "url_slug": ("text", "The product's part of its page's address."),
        "is_visible": ("bool", "Whether shoppers see the product."),
        "tags": ("json", "The product's tags, as a JSON list."),
        "variant_attributes": (
            "json",
            "What the variants differ by, such as Size, as a JSON list.",
        ),
        "created_on": ("timestamp", "When the product was created, UTC."),
        "modified_on": ("timestamp", "When the product last changed, UTC."),
        "pricing__base_price__currency": (
            "text",
            "ISO 4217 currency code of a digital product's prices.",
        ),
        "pricing__base_price__value": (
            "decimal",
            "A digital product's price; other kinds are priced by variant.",
        ),
        "pricing__sale_price__value": ("decimal", "A digital product's sale price."),
        "pricing__on_sale": ("bool", "Whether a digital product is on sale."),
    },
    lists={"images": ("images",), "variants": ("variants",)},
    nested_required={"images": ("id", "url"), "variants": ("id",)},
    nested={
        "images": {
            "id": ("text", "Squarespace image identity."),
            "order_index": ("bigint", "The image's place in the product's list."),
            "url": ("text", "The image's public address, at its full size."),
            "alt_text": ("text", "The image's alternative text."),
        },
        "variants": {
            "id": ("text", "Squarespace variant identity."),
            "sku": ("text", "The variant's SKU."),
            "gtin": ("text", "The variant's global trade item number."),
            "mpn": ("text", "The variant's manufacturer part number."),
            "attributes": (
                "json",
                "The variant's options, such as its size, as a JSON object.",
            ),
            "pricing__base_price__currency": (
                "text",
                "ISO 4217 currency code of the variant's prices.",
            ),
            "pricing__base_price__value": ("decimal", "The variant's price."),
            "pricing__sale_price__value": ("decimal", "The variant's sale price."),
            "pricing__on_sale": (
                "bool",
                "Whether the variant sells at its sale price.",
            ),
            "image__id": ("text", "The product image chosen for the variant."),
            "stock__quantity": ("bigint", "Units that can be bought."),
            "stock__unlimited": ("bool", "Whether stock is unlimited."),
            "shipping_measurements__weight__value": ("decimal", "Shipping weight."),
            "shipping_measurements__weight__unit": (
                "text",
                "Unit of the shipping weight: POUND or KILOGRAM.",
            ),
        },
    },
)

INVENTORY = TableSpec(
    name="inventory",
    path="1.0/commerce/inventory",
    selector="inventory",
    key=("variant_id",),
    description="Current stock of each physical and service product variant.",
    fields={
        "variant_id": ("text", "The variant in stock."),
        "sku": ("text", "The variant's SKU."),
        "descriptor": ("text", "The product's name and the variant's options."),
        "is_unlimited": ("bool", "Whether stock is unlimited, so not counted."),
        "quantity": (
            "bigint",
            "Units in stock; the last count when stock is unlimited.",
        ),
    },
)

CONTACTS = TableSpec(
    name="contacts",
    path="v1/contacts",
    selector="contacts",
    key=("id",),
    description="The site's contacts: customers, subscribers and donors.",
    fields={
        "id": ("text", "Squarespace contact identity; an order's customer ID."),
        "first_name": ("text", "First name."),
        "last_name": ("text", "Last name."),
        "locale": ("text", "The contact's language and region."),
        "created_on": ("timestamp", "When the contact was created, UTC."),
        "primary_email__email": ("text", "Primary email address."),
        "primary_email__accepts_marketing__accepts_marketing": (
            "bool",
            "Whether the contact accepts marketing email.",
        ),
        "primary_email__accepts_marketing__joined_on": (
            "timestamp",
            "When the contact joined the marketing list, UTC.",
        ),
        "primary_email__accepts_marketing__left_on": (
            "timestamp",
            "When the contact left the marketing list, UTC.",
        ),
        "default_shipping_address__id": ("text", "Default shipping address identity."),
        "default_shipping_address__address__first_name": (
            "text",
            "First name on the default shipping address.",
        ),
        "default_shipping_address__address__last_name": (
            "text",
            "Last name on the default shipping address.",
        ),
        "default_shipping_address__address__line1": (
            "text",
            "Default shipping street address.",
        ),
        "default_shipping_address__address__line2": (
            "text",
            "Default shipping apartment, suite or unit.",
        ),
        "default_shipping_address__address__phone_number": (
            "text",
            "Phone number on the default shipping address.",
        ),
        "default_shipping_address__address__city": ("text", "Default shipping city."),
        "default_shipping_address__address__region": (
            "text",
            "Default shipping state, province or region.",
        ),
        "default_shipping_address__address__postal_code": (
            "text",
            "Default shipping postal code.",
        ),
        "default_shipping_address__address__country_code": (
            "text",
            "Default shipping country, ISO 3166-1 alpha-2.",
        ),
    },
)

DISCOUNTS = TableSpec(
    name="discounts",
    path="v1/commerce/discounts",
    selector="discounts",
    key=("id",),
    description="The site's discounts: active, scheduled and expired.",
    fields={
        "id": ("text", "Squarespace discount identity."),
        "name": ("text", "The discount's name."),
        "status": ("text", "ACTIVE, SCHEDULED or EXPIRED."),
        "trigger__type": (
            "text",
            "Whether a promo code or the cart alone starts the discount.",
        ),
        "trigger__promo_code": ("text", "The promo code, if one is needed."),
        "template__type": (
            "text",
            "What the discount gives, such as PERCENTAGE or FREE_SHIPPING.",
        ),
        "template__discount_amount__currency": (
            "text",
            "ISO 4217 currency code of a fixed discount.",
        ),
        "template__discount_amount__value": (
            "decimal",
            "Amount a fixed discount takes off.",
        ),
        "template__percentage": ("decimal", "Percentage taken off the cart."),
        "template__discount_percentage": (
            "decimal",
            "Percentage taken off each reward item of a buy X get Y discount.",
        ),
        "template__max_applications_per_cart": (
            "bigint",
            "Times a buy X get Y discount applies to one cart; 0 is no limit.",
        ),
        "criteria__type": (
            "text",
            "What qualifies: ANY_ORDER, CART_TOTAL, PRODUCT or BUY_X_GET_Y.",
        ),
        "criteria__product_id": ("text", "The product a PRODUCT discount needs."),
        "criteria__minimum_cart_total__currency": (
            "text",
            "ISO 4217 currency code of the smallest cart that qualifies.",
        ),
        "criteria__minimum_cart_total__value": (
            "decimal",
            "The smallest cart that qualifies for a CART_TOTAL discount.",
        ),
        "criteria__criteria_product_ids": (
            "json",
            "Products a buy X get Y discount needs, as a JSON list.",
        ),
        "criteria__required_full_price_quantity": (
            "bigint",
            "Units a buy X get Y discount needs at full price.",
        ),
        "criteria__reward_product_ids": (
            "json",
            "Products a buy X get Y discount applies to, as a JSON list.",
        ),
        "criteria__eligible_for_discount_quantity": (
            "bigint",
            "Units a buy X get Y discount applies to.",
        ),
        "is_limited_uses": ("bool", "Whether the site-wide number of uses is capped."),
        "max_uses_allowed": ("bigint", "The most uses allowed, if capped."),
        "is_once_per_customer": ("bool", "Whether a customer can use it only once."),
        "number_of_uses": ("bigint", "Times the discount has been used."),
        "valid_from": ("timestamp", "When the discount starts, UTC."),
        "valid_to": ("timestamp", "When the discount ends, UTC; null if it does not."),
        "last_redeemed_at": ("timestamp", "When the discount was last used, UTC."),
    },
)

STORE_PAGES = TableSpec(
    name="store_pages",
    path="1.0/commerce/store_pages",
    selector="storePages",
    key=("id",),
    description="The site's store pages, which products are listed on.",
    fields={
        "id": ("text", "Squarespace store page identity."),
        "title": ("text", "The page's title."),
        "url_slug": ("text", "The page's part of its address."),
        "is_enabled": ("bool", "Whether the page is on."),
    },
)

SNAPSHOTS = (PRODUCTS, INVENTORY, CONTACTS, DISCOUNTS, STORE_PAGES)
