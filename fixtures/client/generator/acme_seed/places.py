"""Stable, invented destinations for Acme's customers, shared across orders."""

from typing import TYPE_CHECKING

from acme_seed.destinations import COUNTRYSIDE, DESTINATIONS, DIVIDED
from acme_seed.dice import Dice

if TYPE_CHECKING:
    from acme_seed.rows import JsonObject

# Keep the original country draw so Canadian, British and US sales don't change.
COUNTRIES = (("US", 785), ("CA", 80), ("GB", 40))
CANADA = (
    (("ON", "Ontario", "Toronto"), 35),
    (("QC", "Quebec", "Montreal"), 20),
    (("BC", "British Columbia", "Vancouver"), 15),
    (("AB", "Alberta", "Calgary"), 10),
)
BRITAIN = ((("ENG", "England", "London"), 35), (("SCT", "Scotland", "Edinburgh"), 5))

# An outdoor brand with stronger markets in the West and northern New England.
STRONG = {"CO", "ID", "ME", "MT", "OR", "UT", "VT", "WA", "WY"}
MARKETS = [
    (place, size * (1.7 if place[0] in STRONG else 1) * Dice(place).between("affinity", 0.6, 1.4))
    for place, size in DESTINATIONS
]
# Some orders ship outside metros. Others lack a field or have a stale postal code.
CASES = (
    ("complete", 68),
    ("no_zip", 19),
    ("rural", 6),
    ("divided", 3),
    ("no_city", 2),
    ("conflict", 1),
    ("incomplete", 1),
)


def _us(dice: Dice) -> tuple[str, str, str | None, str | None]:
    case = dice.pick("quality", CASES)
    if case == "rural":
        return dice.pick("destination", COUNTRYSIDE)
    if case in {"no_city", "divided"}:
        state, region, city, postal = dice.pick("destination", DIVIDED)
        return state, region, None if case == "no_city" else city, postal
    state, region, city, postal = dice.pick("destination", MARKETS)
    if case == "incomplete":
        return state, region, None, None
    if case == "conflict":
        postal = "02108" if state != "MA" else "10001"
    if case == "no_zip":
        return state, region, city, None
    if dice.chance("extended", 0.15):
        postal += f"-{int(dice.roll('extension') * 10000):04d}"
    return state, region, city, postal


def address(customer: int) -> JsonObject:
    """The customer's shipping address, the same on every order, as Admin GraphQL gives it."""
    dice = Dice(("address", customer))
    code = dice.pick("place", COUNTRIES)
    if code == "US":
        country = "United States"
        region_code, region, city, postal = _us(dice)
    else:
        country = "Canada" if code == "CA" else "United Kingdom"
        region_code, region, city = dice.pick("destination", CANADA if code == "CA" else BRITAIN)
        postal = None
    return {
        "firstName": None,
        "lastName": None,
        "company": None,
        "city": city,
        "province": region,
        "provinceCode": region_code,
        "zip": postal,
        "country": country,
        "countryCodeV2": code,
    }
