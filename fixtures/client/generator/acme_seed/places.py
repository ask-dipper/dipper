"""Where Acme's customers live: a shipping address for each, kept across their orders.

Countries follow about the shares of Acme's sessions (sessions.py): 88% United States, 8%
Canada, 4% United Kingdom. Regions within each follow population, roughly, and each has one
large city. Addresses carry no name, company, street, or postal code.
"""

from typing import TYPE_CHECKING

from acme_seed.dice import Dice

if TYPE_CHECKING:
    from acme_seed.rows import JsonObject

# (country code, country, region code, region, city), with each place's share of customers.
PLACES = (
    (("US", "United States", "CA", "California", "Los Angeles"), 0.105),
    (("US", "United States", "TX", "Texas", "Houston"), 0.08),
    (("US", "United States", "FL", "Florida", "Miami"), 0.06),
    (("US", "United States", "NY", "New York", "New York"), 0.07),
    (("US", "United States", "PA", "Pennsylvania", "Philadelphia"), 0.035),
    (("US", "United States", "IL", "Illinois", "Chicago"), 0.035),
    (("US", "United States", "OH", "Ohio", "Columbus"), 0.03),
    (("US", "United States", "GA", "Georgia", "Atlanta"), 0.03),
    (("US", "United States", "NC", "North Carolina", "Charlotte"), 0.03),
    (("US", "United States", "MI", "Michigan", "Detroit"), 0.025),
    (("US", "United States", "WA", "Washington", "Seattle"), 0.03),
    (("US", "United States", "MA", "Massachusetts", "Boston"), 0.03),
    (("US", "United States", "CO", "Colorado", "Denver"), 0.025),
    (("US", "United States", "VA", "Virginia", "Richmond"), 0.025),
    (("US", "United States", "NJ", "New Jersey", "Newark"), 0.025),
    (("US", "United States", "AZ", "Arizona", "Phoenix"), 0.02),
    (("US", "United States", "OR", "Oregon", "Portland"), 0.02),
    (("US", "United States", "MN", "Minnesota", "Minneapolis"), 0.02),
    (("US", "United States", "TN", "Tennessee", "Nashville"), 0.02),
    (("US", "United States", "UT", "Utah", "Salt Lake City"), 0.015),
    (("US", "United States", "WI", "Wisconsin", "Milwaukee"), 0.015),
    (("US", "United States", "MD", "Maryland", "Baltimore"), 0.015),
    (("US", "United States", "MO", "Missouri", "St. Louis"), 0.015),
    (("US", "United States", "VT", "Vermont", "Burlington"), 0.005),
    (("US", "United States", "ME", "Maine", "Portland"), 0.005),
    (("CA", "Canada", "ON", "Ontario", "Toronto"), 0.035),
    (("CA", "Canada", "QC", "Quebec", "Montreal"), 0.02),
    (("CA", "Canada", "BC", "British Columbia", "Vancouver"), 0.015),
    (("CA", "Canada", "AB", "Alberta", "Calgary"), 0.01),
    (("GB", "United Kingdom", "ENG", "England", "London"), 0.035),
    (("GB", "United Kingdom", "SCT", "Scotland", "Edinburgh"), 0.005),
)


def address(customer: int) -> JsonObject:
    """The customer's shipping address, the same on every order, as Admin GraphQL gives it."""
    code, country, region_code, region, city = Dice(("address", customer)).pick("place", PLACES)
    return {
        "firstName": None,
        "lastName": None,
        "company": None,
        "city": city,
        "province": region,
        "provinceCode": region_code,
        "zip": None,
        "country": country,
        "countryCodeV2": code,
    }
