"""Run the untrusted workbook reader with no inherited credentials."""

import subprocess
import sys
from pathlib import Path

from pydantic import TypeAdapter

_ROWS = TypeAdapter(list[tuple[int, str]])


def extract(data: bytes, title: str) -> list[tuple[int, str]]:
    worker = Path(__file__).with_name("workbook.py")
    try:
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(worker)],
            env={"OPENPYXL_LXML": "False", "OPENPYXL_DEFUSEDXML": "True"},
            input=title.encode() + b"\n" + data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=15,
            check=False,
        )
        if result.returncode == 0:
            return _ROWS.validate_json(result.stdout)
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    raise ValueError("BILL: worksheet missing, empty, unsafe or unreadable")
