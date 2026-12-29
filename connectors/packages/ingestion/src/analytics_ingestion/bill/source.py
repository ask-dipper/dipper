"""Validate the full bill window before yielding its first row."""

import re
from collections.abc import Iterator, Mapping
from datetime import UTC, date, datetime
from decimal import Decimal
from functools import cached_property

import dlt
from analytics_client_config.sources.bill import Bill, FilteredSheets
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


type Window = tuple[datetime, datetime]


def _bound(moment: datetime) -> str:
    if moment.tzinfo is None or moment.microsecond % 1000:
        raise ValueError("BILL: expected a timezone and millisecond window precision")
    return (
        moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    )


def _updated(item: Row, window: Window) -> datetime:
    try:
        value = datetime.fromisoformat(required(item, "updatedTime"))
        if value.tzinfo is not None and window[0] <= value < window[1]:
            return value.astimezone(UTC)
    except (ValueError, OverflowError):
        pass
    raise ValueError("BILL: missing, invalid or out-of-window update time")


class Selection:
    def __init__(self, api: Gateway, options: Bill, window: Window) -> None:
        self.window = window
        self.api = api
        self.title = options.xlsx_worksheet
        self.by_vendor = options.xlsx_by_vendor
        self.rows: dict[str, list[Row]] = {spec.name: [] for spec in SPECS}
        self.vendors: set[str] = set()
        self.bills: set[str] = set()
        self.documents: set[str] = set()
        self.bytes_left = 64 * 1024 * 1024
        self.files = 0
        self.scope: tuple[str | None, ...] = (
            (None,)
            if options.vendor_scope == "ALL"
            else tuple(dict.fromkeys(options.vendor_scope.split(",")))
        )
        for vendor in self.scope:
            self._vendor(vendor)

    def _vendor(self, vendor: str | None) -> None:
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

    @cached_property
    def window_rows(self) -> dict[str, list[Row]]:
        # A caller can read the vendor snapshot alone with a history-wide
        # interval. Never scan bills until a windowed resource is selected.
        start, end = map(_bound, self.window)
        interval = f'updatedTime:gte:"{start}",updatedTime:lt:"{end}"'
        for vendor in self.scope:
            self._scan(vendor, interval)
        return self.rows

    def _scan(self, vendor: str | None, interval: str) -> None:
        filters = f"vendorId:eq:{vendor},{interval}" if vendor else interval
        for item in self.api.listing("bills", filters):
            key = _identity(item, "00n", self.bills)
            owner = required(item, "vendorId")
            if owner not in self.vendors or (vendor and owner != vendor):
                raise ValueError("BILL: bill outside vendor scope")
            ids: Row = {
                "bill_id": key,
                "vendor_id": owner,
                "bill_updated_at": _updated(item, self.window),
            }
            self.rows["bills"].append(ids | _bill(item))
            for document in self.api.listing(f"documents/bills/{key}"):
                self._document(ids, document)

    def _document(self, ids: Row, item: Row) -> None:
        key = _identity(item, "00h", self.documents)
        links = ids | {"document_id": key}
        name = required(item, "name").rsplit("/", 1)[-1].strip()
        xlsx = name.lower().endswith(".xlsx")
        count = 0
        selected = self.title or self.by_vendor.get(required(ids, "vendor_id"))
        if isinstance(selected, FilteredSheets) and not name.startswith(
            selected.prefixes
        ):
            selected = None
        if xlsx and selected is not None:
            self.files += 1
            if self.files > 50 or item.get("scanStatus") != "CLEAN":
                raise ValueError("BILL: workbook limit exceeded or scan not clean")
            choice = (
                selected.sheets if isinstance(selected, FilteredSheets) else selected
            )
            rows = extract(self.api.download(item), choice)
            count = len(rows)
            for slot, index, cells in rows:
                self.bytes_left -= len(cells)
                if self.bytes_left < 0 or len(self.rows["worksheet_rows"]) >= 250_000:
                    raise ValueError("BILL: worksheet output limit exceeded")
                self.rows["worksheet_rows"].append(
                    links
                    | {
                        "worksheet_index": slot,
                        "row_number": index,
                        "cells_json": cells,
                    }
                )
        self.rows["attachments"].append(
            links | {"is_xlsx": xlsx, "imported_rows": count}
        )


def _resource(spec: TableSpec, selection: Selection) -> DltResource:
    def rows() -> Iterator[object]:
        records = selection.rows if spec.window is None else selection.window_rows
        yield from records[spec.name]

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
def _source(selection: Selection) -> Iterator[DltResource]:
    for spec in SPECS:
        yield _resource(spec, selection)


def windowed(options: Bill) -> WindowedSource:
    def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
        return _source(Selection(Gateway(env), options, (start, end)))

    return WindowedSource("bill", tuple(spec.manifest for spec in SPECS), read)
