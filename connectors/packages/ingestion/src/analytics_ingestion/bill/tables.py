"""The only columns allowed into raw BILL tables."""

from typing import Literal

from analytics_ingestion.kit.rest import TableSpec

VENDOR_ID: tuple[Literal["text"], str] = ("text", "BILL vendor identifier.")
ARCHIVED: tuple[Literal["bool"], str] = (
    "bool",
    "Whether BILL marks this vendor archived.",
)
BILL_ID: tuple[Literal["text"], str] = (
    "text",
    "BILL accounts payable bill identifier, not the user-entered invoice number.",
)
DUE_DATE: tuple[Literal["date"], str] = ("date", "Payment due date.")
AMOUNT: tuple[Literal["decimal"], str] = (
    "decimal",
    "Bill amount in the local currency reported by BILL, without conversion.",
)
DOCUMENT_ID: tuple[Literal["text"], str] = ("text", "Final BILL document identifier.")
IS_XLSX: tuple[Literal["bool"], str] = (
    "bool",
    "Whether the document has an XLSX extension.",
)
IMPORTED_ROWS: tuple[Literal["bigint"], str] = (
    "bigint",
    "Nonempty rows read on this pass, zero for skipped files.",
)
WORKSHEET_INDEX: tuple[Literal["bigint"], str] = (
    "bigint",
    "One-based position in the worksheet selection, not the workbook.",
)
ROW_NUMBER: tuple[Literal["bigint"], str] = (
    "bigint",
    "One-based position in the worksheet, including gaps.",
)
CELLS_JSON: tuple[Literal["text"], str] = (
    "text",
    "Raw cells in column order as a JSON array. May contain personal data.",
)

UPDATED: tuple[Literal["timestamp"], str] = (
    "timestamp",
    "When BILL last updated the parent bill, UTC.",
)

SPECS = (
    TableSpec(
        "vendors",
        "vendors",
        {"vendor_id": VENDOR_ID, "archived": ARCHIVED},
        ("vendor_id",),
        "One row per vendor, as last observed.",
    ),
    TableSpec(
        "bills",
        "bills",
        {
            "bill_id": BILL_ID,
            "vendor_id": VENDOR_ID,
            "bill_updated_at": UPDATED,
            "due_date": DUE_DATE,
            "amount": AMOUNT,
        },
        ("bill_id",),
        "One row per accounts payable bill, as last observed.",
        window="bill_updated_at",
    ),
    TableSpec(
        "attachments",
        "documents/bills/{billId}",
        {
            "document_id": DOCUMENT_ID,
            "bill_id": BILL_ID,
            "vendor_id": VENDOR_ID,
            "bill_updated_at": UPDATED,
            "is_xlsx": IS_XLSX,
            "imported_rows": IMPORTED_ROWS,
        },
        ("document_id",),
        "One row per final bill document, as last observed.",
        window="bill_updated_at",
    ),
    TableSpec(
        "worksheet_rows",
        "downloadLink",
        {
            "document_id": DOCUMENT_ID,
            "bill_id": BILL_ID,
            "vendor_id": VENDOR_ID,
            "bill_updated_at": UPDATED,
            "worksheet_index": WORKSHEET_INDEX,
            "row_number": ROW_NUMBER,
            "cells_json": CELLS_JSON,
        },
        ("document_id", "worksheet_index", "row_number"),
        "One row per nonempty position per selected worksheet per document.",
        window="bill_updated_at",
    ),
)
