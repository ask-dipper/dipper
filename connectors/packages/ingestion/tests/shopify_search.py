"""How the fake shop matches an order search's timestamp terms."""

import re

from analytics_ingestion.shopify.jsonvalue import JsonObject

KEYS = {"updated_at": "updatedAt", "created_at": "createdAt"}
TERM = re.compile(r'(updated_at|created_at):(>=|<)"([^"]+)"')


def matches(data: JsonObject, search: str) -> bool:
    """Whether the order meets every term of the search."""
    terms = (
        (str(term.group(1)), str(term.group(2)), str(term.group(3)))
        for term in TERM.finditer(search)
    )
    return all(
        str(data[KEYS[name]]) >= value
        if operator == ">="
        else str(data[KEYS[name]]) < value
        for name, operator, value in terms
    )
