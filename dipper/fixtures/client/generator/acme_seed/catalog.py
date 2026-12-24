"""What Acme sells: its own house line and 180 gifts, with when and how well each sells.

The house line is Acme's own: apparel in sizes, a tote, a mug, a throw, a candle, a notebook, and
a print. The gifts take their names, usual prices, popularity, seasons, launch months, and which
ones sell together from a real online gift shop (borrowed.py). Prices become dollars at five
times the shop's pounds, and costs a share of the price. A few products have no cost recorded,
as in many real stores. Each gift's type comes from words in its name.
"""

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from functools import cache

from acme_seed import borrowed
from acme_seed.dice import Dice

CENT = Decimal("0.01")
# Acme's first month. A gift the borrowed shop sold from its first month is on sale from here,
# and one it launched n months later launches n months after this.
# The first month Acme opened, so 2+ years of history reach from here through late 2026.
OPENED = date(2024, 11, 1)
# The house line's share of items sold; the gifts share the rest by their popularity.
HOUSE_SHARE = 0.35
PRICE_RATE, LOWEST_PRICE, HIGHEST_PRICE = 5, 6, 120
COST_SHARE = (0.28, 0.42)
NO_COST = 0.08
GIFTS_FIRST = 1001
CLOTHES = (("XS", 0.06), ("S", 0.2), ("M", 0.32), ("L", 0.27), ("XL", 0.15))
SOCKS = (("S/M", 0.45), ("L/XL", 0.55))
WINTER = (1.3, 1.1, 0.9, 0.7, 0.6, 0.5, 0.5, 0.6, 0.9, 1.2, 1.5, 2.2)
FLAT = (1.0,) * 12
# A gift's type is the first whose words its name holds, or Gifts.
TYPES = (
    ("Holiday", ("CHRISTMAS", "CRACKER", "ADVENT", "STOCKING")),
    ("Comfort", ("HOT WATER BOTTLE", "HAND WARMER")),
    ("Candles & Lighting", ("T-LIGHT", "NIGHT LIGHT", "CANDLE", "LANTERN")),
    ("Baking", ("CAKE", "BAKING", "COOKIE", "JELLY", "LOAF", "JAM MAKING")),
    ("Bags", ("BAG", "SHOPPER")),
    ("Tableware", ("TEACUP", "TEA SET", "TEAPOT", "PLATE", "NAPKIN", "BOWL", "GLASS", "CUTLERY")),
    ("Kitchen", ("SCALES", "RECIPE", "SHOPPING LIST", "PEGS", "APRON", "POPCORN", "TIN")),
    ("Kids & Games", ("CARDS", "CARD GAME", "FELTCRAFT", "CHILDRENS", "DOLLY", "SPACEBOY")),
    ("Stationery", ("NOTEBOOK", "GIFT TAGS", "CARD WALLET", "RULER")),
    ("Home Decor", ("HEART", "SIGN", "FRAME", "CLOCK", "DOORMAT", "BUNTING", "WICKER", "WORD")),
)


@dataclass(frozen=True)
class Product:
    """One thing Acme sells. A product without a cost has none recorded in Shopify.

    ``weight`` is its share of the items sold in an average month, ``seasons`` how that share
    changes in each calendar month, and ``sizes`` each size and its share, if it comes in sizes.
    """

    number: int
    title: str
    product_type: str
    price: Decimal
    cost: Decimal | None
    weight: float
    launched: date = OPENED
    seasons: tuple[float, ...] = FLAT
    sizes: tuple[tuple[str, float], ...] = ()

    @property
    def handle(self) -> str:
        """The product's address on the online store, as in ``/products/<handle>``."""
        return re.sub(r"[^a-z0-9]+", "-", self.title.lower()).strip("-")

    @property
    def variant_sizes(self) -> tuple[str | None, ...]:
        """The size of each variant, or None for a product's only variant."""
        return tuple(name for name, _ in self.sizes) or (None,)

    def variant(self, size: str | None) -> int:
        """The ID number of the product's variant in ``size``, or its only variant."""
        names = [name for name, _ in self.sizes]
        return self.number * 10 + (names.index(size) + 1 if size else 0)

    def sku(self, size: str | None) -> str:
        """The SKU of the product's variant in ``size``, or of its only variant."""
        return f"ACME-{self.number}-{size}" if size else f"ACME-{self.number}"


@dataclass(frozen=True)
class House:
    """One product of Acme's own line, before its weight becomes a share of items sold."""

    number: int
    title: str
    product_type: str
    price: str
    cost: str | None
    sells: int
    seasons: tuple[float, ...] = FLAT
    sizes: tuple[tuple[str, float], ...] = ()


# Acme's own line, with how often each sells beside the others.
_HOUSE = (
    House(101, "Everyday Tee", "Apparel", "28.00", "9.10", 30, sizes=CLOTHES),
    House(102, "Weekend Hoodie", "Apparel", "68.00", "24.50", 12, WINTER, CLOTHES),
    House(103, "Canvas Tote", "Bags", "24.00", "6.80", 14),
    House(104, "Wool Socks", "Apparel", "18.00", "4.20", 22, WINTER, SOCKS),
    House(105, "Stoneware Mug", "Tableware", "22.00", "7.40", 16),
    House(106, "Linen Throw", "Home Decor", "94.00", "38.00", 6, WINTER),
    House(107, "Cedar Candle", "Candles & Lighting", "32.00", "8.90", 12),
    House(108, "Field Notebook", "Stationery", "14.00", None, 10),
    House(109, "Art Print", "Home Decor", "45.00", None, 4),
)
# Acme's own pairs, as (product, product, how strongly), beside the borrowed gifts' pairs.
_HOUSE_PAIRS = ((101, 104, 300), (102, 104, 250), (105, 107, 200), (106, 107, 150), (108, 103, 80))


def product_type(title: str) -> str:
    """The type of a gift named ``title``."""
    words = title.upper()
    return next((kind for kind, names in TYPES if any(name in words for name in names)), "Gifts")


def launch_day(months: int) -> date:
    """The day a gift the borrowed shop first sold ``months`` into its sales launches at Acme."""
    total = OPENED.year * 12 + (OPENED.month - 1) + months
    year, month = divmod(total, 12)
    return date(year, month + 1, 1)


def _house(item: House, total: int) -> Product:
    return Product(
        item.number,
        item.title,
        item.product_type,
        Decimal(item.price),
        None if item.cost is None else Decimal(item.cost),
        item.sells / total * HOUSE_SHARE,
        seasons=item.seasons,
        sizes=item.sizes,
    )


def _gift(number: int, item: borrowed.BorrowedProduct, total: float) -> Product:
    dice = Dice(("catalog", number))
    pounds = round(item.price * PRICE_RATE)
    price = Decimal(min(HIGHEST_PRICE, max(LOWEST_PRICE, pounds))).quantize(CENT)
    cost = (price * Decimal(str(round(dice.between("cost", *COST_SHARE), 3)))).quantize(CENT)
    return Product(
        number,
        item.title,
        product_type(item.title),
        price,
        None if dice.chance("no cost", NO_COST) else cost,
        item.monthly / total * (1 - HOUSE_SHARE),
        launch_day(item.launched),
        item.seasons,
    )


def _catalog() -> tuple[Product, ...]:
    sells = sum(item.sells for item in _HOUSE)
    monthly = sum(item.monthly for item in borrowed.PRODUCTS)
    return (
        *(_house(item, sells) for item in _HOUSE),
        *(_gift(GIFTS_FIRST + n, item, monthly) for n, item in enumerate(borrowed.PRODUCTS)),
    )


def _partners() -> dict[int, tuple[tuple[int, float], ...]]:
    """Each product's partners, as (partner, how strongly), both ways for the house pairs."""
    gifts = {item.code: GIFTS_FIRST + n for n, item in enumerate(borrowed.PRODUCTS)}
    pairs = [
        *((a, b, strength) for a, b, strength in _HOUSE_PAIRS),
        *((b, a, strength) for a, b, strength in _HOUSE_PAIRS),
        *((gifts[a], gifts[b], orders) for a, b, orders in borrowed.PAIRS),
    ]
    found: dict[int, list[tuple[int, float]]] = {}
    for a, b, strength in pairs:
        found.setdefault(a, []).append((b, strength))
    return {number: tuple(partners) for number, partners in found.items()}


PRODUCTS = _catalog()
BY_NUMBER = {product.number: product for product in PRODUCTS}
PARTNERS = _partners()


@cache
def on_sale(month: date) -> tuple[tuple[Product, float], ...]:
    """Each product on sale in ``month``, its first day, with its weight that month."""
    return tuple(
        (product, product.weight * product.seasons[month.month - 1])
        for product in PRODUCTS
        if product.launched <= month
    )


def partners(product: Product, month: date) -> list[tuple[Product, float]]:
    """The products on sale in ``month``, its first day, that sell with ``product``."""
    return [
        (BY_NUMBER[number], strength)
        for number, strength in PARTNERS.get(product.number, ())
        if BY_NUMBER[number].launched <= month
    ]


COLLECTIONS: tuple[tuple[str, str, str], ...] = (
    ("all", "All Products", "Complete Acme catalog"),
    ("new-arrivals", "New Arrivals", "Recent seasonal releases and drops"),
    ("sale", "Seasonal Sale", "Promotional markdown favorites"),
    ("gifts-under-25", "Gifts Under $25", "Everyday gifting picks under $25"),
    ("apparel", "Apparel & Basics", "Organic cotton essentials and outerwear"),
    ("home-and-bags", "Home & Totes", "Heavyweight totes, throws, and home goods"),
    ("holiday-favorites", "Holiday Favorites", "Peak Q4 gifting and winter warmers"),
)


HOLIDAY_NOV_WEIGHT = 1.3
HOLIDAY_DEC_WEIGHT = 1.4


def product_collections(product: Product) -> tuple[str, ...]:
    """Return Shopify collection handles matching ``product``."""
    handles = ["all"]
    if product.launched >= date(2025, 11, 1):
        handles.append("new-arrivals")
    if product.price <= Decimal("25.00"):
        handles.append("gifts-under-25")
    if product.product_type == "Apparel":
        handles.append("apparel")
    elif product.product_type in {"Bags", "Home Decor", "Candles & Lighting", "Tableware"}:
        handles.append("home-and-bags")
    if (
        product.seasons[10] >= HOLIDAY_NOV_WEIGHT
        or product.seasons[11] >= HOLIDAY_DEC_WEIGHT
        or product.number % 7 == 0
    ):
        handles.append("holiday-favorites")
    if product.number % 5 == 0:
        handles.append("sale")
    return tuple(handles)
