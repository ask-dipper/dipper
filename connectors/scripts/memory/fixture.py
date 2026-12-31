"""Serve made-up Shopify orders, and made-up rows for the pipes.

``BENCH_DAYS`` is a JSON object of UTC day to the number of orders updated on
it. ``/bench/<rows>`` answers a pipe with that many rows, 1,000 a page. Every
value is generated; nothing is read from a real account."""

import json
import os
import ssl
from functools import cache
from http.server import ThreadingHTTPServer
from typing import override
from urllib.parse import parse_qs, urlsplit

from tests import shopify_fakes
from tests.history_trim_fixture import ShopifyFixture
from tests.shopify_search import matches

PAGE = 1000
Found = tuple[str, dict[str, object]]
CITIES = ["Portland", "Austin", "Denver", "Chicago", "Atlanta", "Boston", "Tampa"]
NAMES = ["Avery", "Jordan", "Morgan", "Riley", "Casey", "Quinn", "Rowan", "Sage"]


@cache
def address(number: int) -> dict[str, object]:
    return {
        "firstName": NAMES[number % 8],
        "lastName": f"{NAMES[number // 8 % 8]}son{number}",
        "company": None,
        "address1": f"{number} North Example Street",
        "address2": f"Unit {number % 90}",
        "city": CITIES[number % 7],
        "province": "Example State",
        "provinceCode": "EX",
        "zip": f"{10000 + number % 80000}",
        "country": "United States",
        "countryCodeV2": "US",
        "phone": f"+1555{number:07d}",
    }


@cache
def product_line(number: int) -> dict[str, object]:
    line = shopify_fakes.line(number, quantity=1 + number % 3, amount="24.50")
    line["title"] = f"Example cotton product with a long name, number {number}"
    line["name"] = f"{line['title']} - size {number % 6}"
    line["variantTitle"] = f"size {number % 6}"
    line["product"] = {"id": f"gid://shopify/Product/{number}"}
    line["variant"] = {"id": f"gid://shopify/ProductVariant/{number}"}
    return line


class Shop(shopify_fakes.FakeShop):
    """The tests' shop, which finds a page of a large day without a scan."""

    searches: dict[str, tuple[list[Found], dict[str, int]]]

    def fill(self, days: dict[str, int]) -> None:
        self.searches = {}
        number = 0
        for day, count in days.items():
            for index in range(count):
                number += 1
                self._order(number, day, 86399 * index // max(count, 1))

    def _order(self, number: int, day: str, second: int) -> None:
        clock = f"{second // 3600:02d}:{second // 60 % 60:02d}:{second % 60:02d}"
        at = f"{day}T{clock}Z"
        person = number * 7919 % 5000
        data = shopify_fakes.order(number, created=at, updated=at, total="73.50")
        data |= {
            "email": f"shopper{person}@example.invalid",
            "phone": f"+1555{person:07d}",
            "customer": {"id": f"gid://shopify/Customer/{person}"},
            "billingAddress": address(person),
            "shippingAddress": address(person + 1),
            "tags": ["subscription", f"cohort-{person % 24}"],
        }
        lines = [
            product_line(number * step % 800 + 1)
            | {"id": f"gid://shopify/LineItem/{number * 10 + step}"}
            for step in (1, 2, 3)
        ]
        self.add(data, lines)

    def _search(self, search: str) -> tuple[list[Found], dict[str, int]]:
        """What a search finds, in order, and the place after each cursor."""
        if search not in self.searches:
            found = [item for item in self.orders.items() if matches(item[1], search)]
            found.sort(key=lambda item: shopify_fakes._key(*item))
            places = {shopify_fakes._key(*item): i + 1 for i, item in enumerate(found)}
            self.searches[search] = found, places
        return self.searches[search]

    @override
    def _matching(self, variables: dict[str, object]) -> list[Found]:
        # The page's rows, plus one to show more.
        found, places = self._search(str(variables["search"]))
        start = places.get(str(variables.get("after") or ""), 0)
        return found[start : start + 251]


def rows(start: int, stop: int) -> list[dict[str, object]]:
    return [
        {
            "id": f"evt-{n:012d}",
            "customer_id": f"cus-{n * 7919 % 250000:09d}",
            "kind": ("open", "click", "send", "bounce")[n % 4],
            "occurred_at": f"2026-01-{n % 28 + 1:02d}T{n % 24:02d}:00:00Z",
            "campaign": f"Example campaign {n % 400}",
            "url": f"https://shop.example/products/{n % 800}?variant={n % 4000}",
            "properties": json.dumps({"device": "phone", "note": "x" * 160, "n": n}),
            "quantity": n % 7,
            "score": n % 1000 / 10,
            "is_test": False,
        }
        for n in range(start, stop)
    ]


class Fixture(ShopifyFixture):
    @override
    def handle(self) -> None:
        self.raw_requestline = self.rfile.readline(65537)
        if not self.raw_requestline or not self.parse_request():
            return
        if self.command == "GET":
            self._rows()
            return
        size = int(self.headers.get("Content-Length", "0"))
        response = SHOP.post(self.path, self.rfile.read(size), {}, 1)
        self._answer(response.body, response.served_version or "")

    def _rows(self) -> None:
        parts = urlsplit(self.path)
        total = int(parts.path.rsplit("/", 1)[1])
        start = int(parse_qs(parts.query).get("from", ["0"])[0])
        stop = min(start + PAGE, total)
        body: dict[str, object] = {"data": rows(start, stop), "next": None}
        if stop < total:
            host = self.headers["Host"]
            body["next"] = f"https://{host}{parts.path}?from={stop}"
        self._answer(json.dumps(body).encode(), "")

    def _answer(self, body: bytes, version: str) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("X-Shopify-API-Version", version)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


SHOP = Shop()


def main() -> None:
    SHOP.fill(json.loads(os.environ.get("BENCH_DAYS") or "{}"))
    with ThreadingHTTPServer(("", 443), Fixture) as server:
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain("/run/e2e/server.crt", "/run/e2e/server.key")
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
