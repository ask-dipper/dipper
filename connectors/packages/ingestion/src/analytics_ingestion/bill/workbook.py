"""Standalone, disposable reader. Neither file names nor cell data go to logs."""

import json
import resource
import sys
from io import BytesIO
from zipfile import ZipFile

from openpyxl import load_workbook
from openpyxl.xml import DEFUSEDXML, LXML

MIB = 1024 * 1024


def _check(data: bytes) -> None:
    if not DEFUSEDXML or LXML:
        raise ValueError
    with ZipFile(BytesIO(data)) as archive:
        members = archive.infolist()
        if len(members) > 512 or len(set(archive.namelist())) != len(members):
            raise ValueError
        if sum(member.file_size for member in members) > 32 * MIB:
            raise ValueError
        for member in members:
            if member.file_size > 200 * max(member.compress_size, 1):
                raise ValueError
        if archive.testzip() is not None:
            raise ValueError


def read(data: bytes, title: str) -> list[tuple[int, str]]:
    _check(data)
    book = load_workbook(
        BytesIO(data), read_only=True, keep_links=False, data_only=False
    )
    try:
        sheet = book[title]
        if sheet.sheet_state != "visible":
            raise ValueError
        # Producer-supplied dimensions can understate the actual sheet.
        sheet.reset_dimensions()
        result: list[tuple[int, str]] = []
        size = 0
        for index, row in enumerate(sheet.iter_rows(), 1):
            if index > 20000 or len(row) > 256:
                raise ValueError
            if any(cell.data_type in ("f", "e") for cell in row):
                raise ValueError
            values: list[object] = [cell.value for cell in row]
            if not any(value is not None and str(value).strip() for value in values):
                continue
            cells = json.dumps(
                values, default=str, allow_nan=False, separators=(",", ":")
            )
            size += len(cells)
            if len(cells) > 65536 or size > 4 * MIB:
                raise ValueError
            result.append((index, cells))
        if not result:
            raise ValueError
        return result
    finally:
        book.close()


if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_AS, (384 * MIB, 384 * MIB))
    resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    name = sys.stdin.buffer.readline().decode().rstrip("\n")
    json.dump(read(sys.stdin.buffer.read(), name), sys.stdout)
