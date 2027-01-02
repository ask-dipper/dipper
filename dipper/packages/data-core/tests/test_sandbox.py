"""A code run's bridge: the script's calls go over the pipe, and its end says how it went."""

import io
import json
from typing import TYPE_CHECKING

from dipper_data_core.sandbox.bridge import PRINTED_LIMIT, run
from dipper_data_core.sandbox.pipe import Call, Done, End

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence
    from pathlib import Path

    from pydantic import JsonValue


def _run(
    code: str, replies: Sequence[Mapping[str, object]], scratch: Path
) -> tuple[list[Call], Done]:
    """The calls the script made, and how it ended."""
    lines = [json.dumps({"code": code})] + [json.dumps({"envelope": reply}) for reply in replies]
    reader, writer = io.StringIO("\n".join(lines) + "\n"), io.StringIO()
    run(reader, writer, scratch)
    *calls, end = writer.getvalue().splitlines()
    return [Call.model_validate_json(call) for call in calls], End.model_validate_json(end).done


ROWS = {
    "columns": [{"name": "orders.count", "title": "Orders Count", "type": "number"}],
    "rows": [{"orders.status": "shipped", "orders.count": 3}, {"orders.status": None}],
}


def test_a_missing_time_or_value_in_a_table_is_null(tmp_path: Path) -> None:
    code = """
import pandas as pd
import dipper

days = pd.to_datetime(pd.Series(["2026-11-20", None]))
counts = pd.Series([3, None], dtype="Int64")
dipper.answer(table=pd.DataFrame({"day": days, "count": counts}))
"""
    _, end = _run(code, [], tmp_path)
    assert end.error is None
    assert end.table is not None
    assert [column.type for column in end.table.columns] == ["time", "number"]
    assert end.table.rows[1] == {"day": None, "count": None}


def test_a_script_reads_rows_and_answers_with_a_table(tmp_path: Path) -> None:
    code = """
import pandas as pd
import dipper

rows = dipper.query({"measures": ["orders.count"], "dimensions": ["orders.status"]})
frame = pd.DataFrame(rows)
print("rows:", len(frame))
frame["day"] = pd.Timestamp("2026-11-20")
frame["big"] = frame["orders.count"] > 2
frame["share"] = frame["orders.count"] / 0
dipper.answer("Most orders shipped.", table=frame)
"""
    calls, end = _run(code, [{"ok": True, "result": ROWS}], tmp_path)
    query: JsonValue = {"measures": ["orders.count"], "dimensions": ["orders.status"]}
    assert calls == [Call(call="query.run", input=query)]
    assert end.printed == "rows: 2\n"
    assert end.answer == "Most orders shipped."
    assert end.error is None
    assert end.table is not None
    assert end.table.model_dump() == {
        "columns": [
            {"name": "orders.status", "title": "orders.status", "type": "string"},
            {"name": "orders.count", "title": "orders.count", "type": "number"},
            {"name": "day", "title": "day", "type": "time"},
            {"name": "big", "title": "big", "type": "boolean"},
            {"name": "share", "title": "share", "type": "number"},
        ],
        "rows": [
            {
                "orders.status": "shipped",
                "orders.count": 3.0,
                "day": "2026-11-20T00:00:00",
                "big": True,
                "share": None,
            },
            {
                "orders.status": None,
                "orders.count": None,
                "day": "2026-11-20T00:00:00",
                "big": False,
                "share": None,
            },
        ],
    }


def test_a_failed_call_raises_and_the_traceback_ends_the_run(tmp_path: Path) -> None:
    code = """
import dipper

try:
    dipper.call("app.list")
except dipper.CommandFailedError as error:
    print("caught", error.code)
dipper.answer("partial", table=[{"a": 1, "b": "x"}, {"a": 2.5, "b": 3}])
dipper.call("app.list", {"everyone": True})
"""
    failed = {"ok": False, "error": {"code": "forbidden", "message": "Not in a run."}}
    calls, end = _run(code, [failed, failed], tmp_path)
    assert [call.input for call in calls] == [{}, {"everyone": True}]
    assert end.printed == "caught forbidden\n"
    assert end.answer == "partial"
    assert end.table is not None
    assert [(column.name, column.type) for column in end.table.columns] == [
        ("a", "number"),
        ("b", "string"),
    ]
    assert "CommandFailedError: app.list failed (forbidden): Not in a run." in (end.error or "")


def test_a_run_that_exits_or_prints_too_much_still_ends(tmp_path: Path) -> None:
    code = f"""
import sys
print("x" * {PRINTED_LIMIT + 10})
sys.exit(0)
"""
    _calls, end = _run(code, [], tmp_path)
    assert end.printed.endswith("\n[Printed 100,011 characters; the rest is cut.]")
    assert end.error is None
    _calls, end = _run("raise SystemExit(3)", [], tmp_path)
    assert end == Done(printed="", error="The script exited with 3.\n")


def test_text_with_half_a_character_still_reaches_dipper(tmp_path: Path) -> None:
    code = r"""
import dipper

print("caf\u00e9 \ud83d!")
dipper.answer("Top \ud83d", table=[{"na\udc00me": "a\ud800b"}])
raise ValueError("bad \udfff")
"""
    _, end = _run(code, [], tmp_path)
    assert end.printed == "caf\u00e9 \ufffd!\n"
    assert end.answer == "Top \ufffd"
    assert end.table is not None
    assert end.table.columns[0].name == "na\ufffdme"
    assert end.table.rows == [{"na\ufffdme": "a\ufffdb"}]
    assert end.error is not None
    assert end.error.endswith("ValueError: bad \ufffd\n")


def test_numpy_values_in_plain_rows_keep_their_kind(tmp_path: Path) -> None:
    code = """
import numpy as np
import dipper

day = np.datetime64("2026-11-20T08:30", "ns")
took = np.timedelta64(90, "s").astype("timedelta64[ns]")
long, both = np.longdouble("1.5"), np.clongdouble(1)
dipper.answer(table=[
    {"day": day, "took": took, "long": long, "both": both},
    {"day": np.datetime64("NaT", "ns"), "took": None, "long": np.longdouble("nan"), "both": None},
])
"""
    _, end = _run(code, [], tmp_path)
    assert end.error is None
    assert end.table is not None
    assert [column.type for column in end.table.columns] == ["time", "string", "number", "string"]
    assert end.table.rows == [
        {"day": "2026-11-20T08:30:00", "took": "0:01:30", "long": 1.5, "both": "(1+0j)"},
        {"day": None, "took": None, "long": None, "both": None},
    ]


def test_a_script_that_is_cancelled_did_not_finish(tmp_path: Path) -> None:
    _, end = _run("import asyncio\nraise asyncio.CancelledError('stopped')\n", [], tmp_path)
    assert end.error is not None
    assert "CancelledError: stopped" in end.error
    _, end = _run("import sys\nsys.exit(['no rows'])\n", [], tmp_path)
    assert end.error == "The script exited with ['no rows'].\n"


def test_the_traceback_starts_at_the_script(tmp_path: Path) -> None:
    _calls, end = _run("def f():\n    return 1 / 0\n\nf()\n", [], tmp_path)
    assert end.error is not None
    assert end.error.startswith("The script stopped with an error.\nTraceback")
    assert "runpy" not in end.error
    assert "bridge.py" not in end.error
    assert end.error.endswith("ZeroDivisionError: division by zero\n")


def test_a_shown_query_asks_dipper_to_keep_its_own_rows(tmp_path: Path) -> None:
    code = """
import dipper

shown = dipper.query({"measures": ["orders.count"]}, show=True)
dipper.query({"measures": ["orders.count"]})
print(shown[0]["orders.count"])
"""
    reply = {"ok": True, "result": ROWS}
    calls, end = _run(code, [reply, reply], tmp_path)
    assert [call.show for call in calls] == [True, None]
    assert end.printed == "3\n"


def test_a_query_with_rows_left_out_fails_instead_of_giving_part(tmp_path: Path) -> None:
    code = """
import dipper

try:
    dipper.query({"measures": ["orders.count"]})
except dipper.CommandFailedError as error:
    print(error)
"""
    calls, end = _run(code, [{"ok": True, "result": {**ROWS, "truncated": True}}], tmp_path)
    assert len(calls) == 1
    assert end.printed.startswith("query.run failed (invalid_input): ")
    assert "more rows than a script can read" in end.printed
    assert "limit" in end.printed


def test_dipper_note_does_nothing_and_calls_no_command(tmp_path: Path) -> None:
    code = """
import dipper
from dipper import note

dipper.note("Synced 14,200 rows.")
note("Milestone reached.", run="r_123")
print("done")
"""
    calls, end = _run(code, [], tmp_path)
    assert calls == []
    assert end.printed == "done\n"
    assert end.error is None
