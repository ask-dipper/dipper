"""Standalone, disposable reader. Neither file names nor cell data go to logs."""

import json
import re
import resource
import sys
from collections.abc import Iterator
from io import BytesIO
from typing import cast
from xml.etree.ElementTree import Element
from zipfile import ZipFile

from openpyxl import load_workbook
from openpyxl.utils.cell import coordinate_to_tuple
from openpyxl.worksheet._read_only import ReadOnlyWorksheet
from openpyxl.xml import DEFUSEDXML, LXML
from openpyxl.xml.functions import iterparse

MIB = 1024 * 1024


def _check(data: bytes) -> None:
    if not DEFUSEDXML or LXML:
        raise ValueError
    with ZipFile(BytesIO(data)) as archive:
        members = archive.infolist()
        if len(members) > 512 or len(set(archive.namelist())) != len(members):
            raise ValueError
        if sum(member.file_size for member in members) > 160 * MIB:
            raise ValueError
        for member in members:
            if member.file_size > 200 * max(member.compress_size, 1):
                raise ValueError
        if archive.testzip() is not None:
            raise ValueError


_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_ROW = _NS + "row"
_CELL = _NS + "c"
_ROW_PATH = [_NS + "worksheet", _NS + "sheetData", _ROW]


def _position(row: Element, previous: int) -> int:
    reference = row.get("r", str(previous + 1))
    if not re.fullmatch(r"[1-9][0-9]{0,5}", reference):
        raise ValueError
    index = int(reference)
    if not previous < index <= 100_000:
        raise ValueError
    column = 0
    for cell in row:
        if cell.tag != _CELL:
            raise ValueError
        column = _column(cell.get("r"), index, column)
    return index


def _column(reference: str | None, index: int, previous: int) -> int:
    if reference is None:
        column = previous + 1
    else:
        if not re.fullmatch(r"[A-Za-z]{1,3}[1-9][0-9]{0,5}", reference):
            raise ValueError
        row, column = coordinate_to_tuple(reference)
        if row != index:
            raise ValueError
    if not previous < column <= 256:
        raise ValueError
    return column


def _coordinates(data: bytes, sheet: object) -> None:
    # Read-only openpyxl silently skips descending rows and overwrites or
    # truncates cells. Validate the exact member selected by pinned openpyxl
    # before using its iterator. Fail closed if its private path changes.
    path: object = vars(sheet).get("_worksheet_path")
    if not isinstance(path, str):
        raise ValueError
    with ZipFile(BytesIO(data)) as archive, archive.open(path) as member:
        events = cast(
            Iterator[tuple[str, Element]],
            iterparse(member, events=("start", "end"), forbid_dtd=True),
        )
        stack: list[str] = []
        previous = 0
        for event, node in events:
            if event == "start":
                if node.tag == _CELL and stack != _ROW_PATH:
                    raise ValueError
                stack.append(node.tag)
            else:
                if node.tag == _ROW:
                    if stack != _ROW_PATH:
                        raise ValueError
                    previous = _position(node, previous)
                    node.clear()
                _ = stack.pop()


def _titles(available: list[str], selection: str | list[str]) -> list[str]:
    if isinstance(selection, str):
        return [selection]  # The global title is required in every workbook.
    if not selection:
        if len(available) != 1:
            raise ValueError
        return available
    if set(available).isdisjoint(selection):
        return []
    return selection  # A partial match must fail, not produce partial rows.


def _rows(data: bytes, sheet: ReadOnlyWorksheet) -> Iterator[tuple[int, str]]:
    if sheet.sheet_state != "visible":
        raise ValueError
    # Producer-supplied dimensions can understate the actual sheet.
    _coordinates(data, sheet)
    sheet.reset_dimensions()
    for index, row in enumerate(sheet.iter_rows(), 1):
        if index > 100_000 or len(row) > 256:
            raise ValueError
        if any(cell.data_type in ("f", "e") for cell in row):
            raise ValueError
        values: list[object] = [cell.value for cell in row]
        if not any(value is not None and str(value).strip() for value in values):
            continue
        yield (
            index,
            json.dumps(values, default=str, allow_nan=False, separators=(",", ":")),
        )


def read(data: bytes, selection: str | list[str] | None) -> list[tuple[int, int, str]]:
    _check(data)
    book = load_workbook(
        BytesIO(data), read_only=True, keep_links=False, data_only=False
    )
    try:
        if selection is None:  # A matching filename rule requested the active sheet.
            active = book.active
            if not isinstance(active, ReadOnlyWorksheet):
                raise ValueError
            selection = active.title
        result: list[tuple[int, int, str]] = []
        size = 0
        for slot, title in enumerate(_titles(book.sheetnames, selection), 1):
            before = len(result)
            for index, cells in _rows(data, book[title]):
                size += len(cells)
                if len(cells) > 65536 or size > 32 * MIB or len(result) >= 100_000:
                    raise ValueError
                result.append((slot, index, cells))
            if len(result) == before:
                raise ValueError
        return result
    finally:
        book.close()


if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_AS, (512 * MIB, 512 * MIB))
    resource.setrlimit(resource.RLIMIT_CPU, (120, 120))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    choice = cast(str | list[str] | None, json.loads(sys.stdin.buffer.readline()))
    json.dump(read(sys.stdin.buffer.read(), choice), sys.stdout)
