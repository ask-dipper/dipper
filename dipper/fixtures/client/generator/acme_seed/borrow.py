"""Write ``borrowed.py``: sales patterns taken from a real online shop, for Acme's generator.

The patterns come from Online Retail II, a UK online gift shop's sales from December 2009 to
December 2011 (concept/client-zero.md#client-zero). Only patterns are kept, never rows: each best
seller's name, usual price, popularity, seasonality, and first month on sale; which of them
customers buy together; and how many days pass between a customer's orders. Acme's generator
makes its own orders from them, so its orders, customers, and visits still join.

Run it once by hand after downloading the workbook from the UCI repository; tests never run it:

    uv run python -m acme_seed.borrow online_retail_II.xlsx borrowed.py
"""

import logging
import string
import sys
from pathlib import Path
from typing import TYPE_CHECKING

import duckdb

if TYPE_CHECKING:
    from collections.abc import Sequence

logger = logging.getLogger(__name__)

PRODUCTS = 180
MONTHS_ON_SALE = 6
# Each product keeps at most this many partners, each bought with it in this many orders at
# least, and this many times as often as chance would give.
PARTNERS, PAIR_ORDERS, PAIR_LIFT = 4, 60, 4.0
# Gaps between a customer's orders, in days: each bucket's first and last day.
GAP_BUCKETS = ((1, 7), (8, 14), (15, 30), (31, 60), (61, 90), (91, 180), (181, 365), (366, 730))

# The workbook's two sheets, one for each year, every value as text.
RAW = """
create table raw as
select
    Invoice as invoice,
    StockCode as stock_code,
    Description as description,
    Quantity as quantity,
    InvoiceDate as invoice_date,
    Price as price,
    "Customer ID" as customer
from read_xlsx($path, sheet = 'Year 2009-2010', all_varchar = true)
union all by name
select
    Invoice as invoice,
    StockCode as stock_code,
    Description as description,
    Quantity as quantity,
    InvoiceDate as invoice_date,
    Price as price,
    "Customer ID" as customer
from read_xlsx($path, sheet = 'Year 2010-2011', all_varchar = true)
"""

# Lines of real products that sold: no cancellations, postage, fees, or free samples. Excel
# stores times as days since 1899-12-30.
LINES = """
create table lines as
select
    invoice,
    upper(stock_code) as stock_code,
    trim(regexp_replace(description, '\\s+', ' ', 'g')) as description,
    quantity::integer as quantity,
    price::decimal(10, 2) as price,
    customer,
    date '1899-12-30' + floor(invoice_date::double)::integer as day
from raw
where invoice not like 'C%'
    and quantity::integer > 0
    and price::decimal(10, 2) > 0
    and regexp_full_match(upper(stock_code), '[0-9]{5}[A-Z]?')
    and description is not null
"""

# The best sellers by orders per month on sale, so a product launched late isn't ranked down.
# A product needs six months on sale, so a holiday launch isn't ranked by its holiday alone.
CHOSEN = """
create table chosen as
with stats as (
    select
        stock_code,
        mode(description) as description,
        median(price) filter (where quantity <= 12) as price,
        count(distinct invoice) as orders,
        min(date_trunc('month', day)) as first_month
    from lines
    group by stock_code
),
lasting as (
    select *, datediff('month', first_month, date '2011-12-01') + 1 as months
    from stats
)
select
    *,
    datediff('month', date '2009-12-01', first_month) as launched,
    orders / months as monthly
from lasting
where price is not null and months >= $months
order by monthly desc, stock_code
limit $products
"""

# Each product's share of a calendar month's orders while on sale, beside its share in an
# average month. A calendar month it was never on sale in has no index.
SEASONS = """
with months as (
    select date_trunc('month', day) as month, count(distinct invoice) as orders
    from lines group by 1
),
mine as (
    select stock_code, date_trunc('month', day) as month, count(distinct invoice) as orders
    from lines
    where stock_code in (select stock_code from chosen)
    group by 1, 2
),
shares as (
    select
        chosen.stock_code,
        month(months.month) as month,
        avg(coalesce(mine.orders, 0) / months.orders) as share
    from chosen
    inner join months on months.month >= chosen.first_month
    left join mine on mine.stock_code = chosen.stock_code and mine.month = months.month
    group by 1, 2
)
select stock_code, month, share / avg(share) over (partition by stock_code) as index
from shares
order by stock_code, month
"""

PAIRS = """
with orders as (
    select distinct invoice, stock_code from lines
    where stock_code in (select stock_code from chosen)
),
together as (
    select a.stock_code as a, b.stock_code as b, count(*) as orders
    from orders as a
    inner join orders as b on a.invoice = b.invoice and a.stock_code <> b.stock_code
    group by 1, 2
),
alone as (select stock_code, count(*) as orders from orders group by 1),
total as (select count(distinct invoice) as orders from orders),
scored as (
    select
        together.a,
        together.b,
        together.orders,
        together.orders * total.orders / (x.orders * y.orders) as lift
    from together
    inner join alone as x on x.stock_code = together.a
    inner join alone as y on y.stock_code = together.b
    cross join total
)
select a, b, orders from scored
where orders >= $orders and lift >= $lift
qualify row_number() over (partition by a order by orders desc, b) <= $partners
order by a, orders desc, b
"""

GAPS = """
with days as (select distinct customer, day from lines where customer is not null),
gaps as (
    select datediff('day', lag(day) over (partition by customer order by day), day) as gap
    from days
)
select gap from gaps where gap is not null
"""


def read_lines(workbook: Path) -> duckdb.DuckDBPyConnection:
    """An in-memory database holding the workbook's sales lines, cleaned, and the best sellers."""
    db = duckdb.connect()
    _ = db.execute("install excel; load excel")
    _ = db.execute(RAW, {"path": str(workbook)})
    _ = db.execute(LINES)
    _ = db.execute(CHOSEN, {"products": PRODUCTS, "months": MONTHS_ON_SALE})
    return db


def title(description: str) -> str:
    """A product name as a shop would write it: ``PARTY BUNTING`` becomes ``Party Bunting``."""
    return string.capwords(description.lower())


def gap_shares(gaps: Sequence[int]) -> list[float]:
    """Each bucket's share of the gaps that fall in any bucket."""
    counts = [sum(low <= gap <= high for gap in gaps) for low, high in GAP_BUCKETS]
    total = sum(counts)
    return [round(count / total, 4) for count in counts]


def module(db: duckdb.DuckDBPyConnection) -> str:
    """The text of ``borrowed.py``."""
    seasons: dict[str, list[float]] = {}
    for code, month, index in db.execute(SEASONS).fetchall():
        seasons.setdefault(str(code), [1.0] * 12)[int(month) - 1] = round(float(index), 2)
    chosen = db.execute(
        "select stock_code, description, price, monthly, launched from chosen "
        "order by monthly desc, stock_code"
    ).fetchall()
    products = "".join(
        f"    BorrowedProduct({str(code)!r}, {title(str(name))!r}, Decimal({str(price)!r}), "
        f"{round(float(monthly), 2)}, {int(launched)}, {tuple(seasons[str(code)])}),\n"
        for code, name, price, monthly, launched in chosen
    )
    query = {"orders": PAIR_ORDERS, "lift": PAIR_LIFT, "partners": PARTNERS}
    pairs = "".join(
        f"    ({str(a)!r}, {str(b)!r}, {int(orders)}),\n"
        for a, b, orders in db.execute(PAIRS, query).fetchall()
    )
    gaps = gap_shares([int(row[0]) for row in db.execute(GAPS).fetchall()])
    return HEADER + (
        f"PRODUCTS: tuple[BorrowedProduct, ...] = (\n{products})\n\n"
        f"PAIRS: tuple[tuple[str, str, int], ...] = (\n{pairs})\n\n"
        f"GAP_BUCKETS = {GAP_BUCKETS!r}\n"
        f"GAP_SHARES = {tuple(gaps)!r}\n"
    )


HEADER = '''"""Sales patterns borrowed from Online Retail II, a UK online gift shop, 2009 to 2011.

Written by borrow.py; don't edit it by hand. Source: Chen, D. (2019). Online Retail II [Dataset].
UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D, licensed under CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Names are reformatted; no sales rows are kept.
"""

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class BorrowedProduct:
    """One of the shop's best sellers.

    ``price`` is its usual price in pounds for a dozen or fewer, ``monthly`` the orders it got
    in an average month on sale, ``launched`` the months from December 2009 to its first sale,
    and ``seasons`` its share of each calendar month's orders beside its average share, or 1
    for a month it was never on sale in.
    """

    code: str
    title: str
    price: Decimal
    monthly: float
    launched: int
    seasons: tuple[float, ...]


# The best sellers, most popular first.
'''


def main() -> None:
    """Read the workbook named first and write the module named second."""
    workbook, target = Path(sys.argv[1]), Path(sys.argv[2])
    _ = target.write_text(module(read_lines(workbook)))
    logger.info("Wrote %s", target)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    main()
