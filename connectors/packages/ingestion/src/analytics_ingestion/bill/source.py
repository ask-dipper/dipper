"""Read a complete selection before exposing any resources to dlt."""

import re
from collections.abc import Iterator, Mapping
from datetime import date, datetime
from decimal import Decimal

import dlt
from analytics_client_config.sources.bill import Bill
from dlt.extract.resource import DltResource
from dlt.extract.source import DltSource

from analytics_ingestion.bill.api import Gateway, Row, required
from analytics_ingestion.bill.tables import SPECS
from analytics_ingestion.bill.worksheet import extract
from analytics_ingestion.kit.rest import TableSpec
from analytics_ingestion.kit.schema import DECLARED_ONLY, with_table
from analytics_ingestion.kit.windowed import WindowedSource


def _identity(item: Row, prefix: str, seen: set[str]) -> str:
    key = required(item, "id")
    if not re.fullmatch(prefix + r"[A-Za-z0-9]{1,40}", key) or key in seen:
        raise ValueError("BILL: invalid, temporary or repeated identifier")
    if len(seen) >= 20000:
        raise ValueError("BILL: record limit exceeded")
    seen.add(key)
    return key


def _bill(item: Row) -> Row:
    raw = item.get("amount")
    if isinstance(raw, bool) or not isinstance(raw, (int, Decimal)):
        raise ValueError("BILL: invalid amount")
    amount = Decimal(raw)
    exponent = amount.as_tuple().exponent
    if (
        not amount.is_finite()
        or amount.adjusted() > 28
        or not isinstance(exponent, int)
        or exponent < -9
    ):
        raise ValueError("BILL: invalid amount")
    try:
        due = date.fromisoformat(required(item, "dueDate"))
        return {"amount": amount, "due_date": due}
    except ValueError:
        pass
    raise ValueError("BILL: invalid due date")


class Selection:
    def __init__(self, api: Gateway, options: Bill) -> None:
        self.api = api
        self.title = options.xlsx_worksheet
        self.rows: dict[str, list[Row]] = {spec.name: [] for spec in SPECS}
        self.vendors: set[str] = set()
        self.bills: set[str] = set()
        self.documents: set[str] = set()
        self.bytes_left = 16 * 1024 * 1024
        self.files = 0
        if options.vendor_scope == "ALL":
            self._scan(None)
        else:
            for vendor in dict.fromkeys(options.vendor_scope.split(",")):
                self._scan(vendor)

    def _scan(self, vendor: str | None) -> None:
        for item in self.api.listing("vendors", f"id:eq:{vendor}" if vendor else None):
            key = _identity(item, "009", self.vendors)
            if vendor and key != vendor:
                raise ValueError("BILL: unexpected vendor")
            archived = item.get("archived")
            if archived is not None and not isinstance(archived, bool):
                raise ValueError("BILL: invalid archived flag")
            self.rows["vendors"].append({"vendor_id": key, "archived": archived})
        if vendor and vendor not in self.vendors:
            raise ValueError("BILL: selected vendor missing")
        for item in self.api.listing(
            "bills", f"vendorId:eq:{vendor}" if vendor else None
        ):
            key = _identity(item, "00n", self.bills)
            owner = required(item, "vendorId")
            if owner not in self.vendors or (vendor and owner != vendor):
                raise ValueError("BILL: bill outside vendor scope")
            ids: Row = {"bill_id": key, "vendor_id": owner}
            self.rows["bills"].append(ids | _bill(item))
            for document in self.api.listing(f"documents/bills/{key}"):
                self._document(ids, document)

    def _document(self, ids: Row, item: Row) -> None:
        key = _identity(item, "00h", self.documents)
        links = ids | {"document_id": key}
        xlsx = required(item, "name").strip().lower().endswith(".xlsx")
        count = 0
        if xlsx and self.title is not None:
            self.files += 1
            if self.files > 50 or item.get("scanStatus") != "CLEAN":
                raise ValueError("BILL: workbook limit exceeded or scan not clean")
            rows = extract(self.api.download(item), self.title)
            count = len(rows)
            for index, cells in rows:
                self.bytes_left -= len(cells)
                if self.bytes_left < 0 or len(self.rows["worksheet_rows"]) >= 50000:
                    raise ValueError("BILL: worksheet output limit exceeded")
                self.rows["worksheet_rows"].append(
                    links | {"row_number": index, "cells_json": cells}
                )
        self.rows["attachments"].append(
            links | {"is_xlsx": xlsx, "imported_rows": count}
        )


def _resource(spec: TableSpec, items: list[Row]) -> DltResource:
    def rows() -> Iterator[object]:
        yield from items

    resource = dlt.resource(
        with_table(rows),
        name=spec.name,
        columns=spec.columns(),
        schema_contract=DECLARED_ONLY,
        write_disposition="merge",
        primary_key=list(spec.key),
    )
    if spec.name == "worksheet_rows":
        # Delete the previous document's entire group, not only matching positions.
        resource.apply_hints(merge_key="document_id")
    return resource


@dlt.source(name="bill", max_table_nesting=0)
def _source(records: dict[str, list[Row]]) -> Iterator[DltResource]:
    for spec in SPECS:
        yield _resource(spec, records[spec.name])


def snapshot(options: Bill) -> WindowedSource:
    def read(env: Mapping[str, str], _start: datetime, _end: datetime) -> DltSource:
        return _source(Selection(Gateway(env), options).rows)

    return WindowedSource("bill", tuple(spec.manifest for spec in SPECS), read)
