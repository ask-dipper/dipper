"""A code run's bridge: the script's calls go over the pipe, and its end says how it went."""

import io
import json
import os
from threading import Thread
from typing import TYPE_CHECKING

import pytest
from dipper_data_core.sandbox import client
from dipper_data_core.sandbox.bridge import PRINTED_LIMIT, run
from dipper_data_core.sandbox.pipe import Call, Done, End, Pipe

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


def test_missing_values_are_empty_cells_and_leave_the_column_its_type(tmp_path: Path) -> None:
    code = """
import pandas as pd
import dipper

day = pd.Timestamp("2026-11-20")
frame = pd.DataFrame({"at": [day, pd.NaT], "flag": pd.array([True, pd.NA], dtype="boolean")})
frame["mixed"] = pd.Series([day.date(), float("nan")], dtype=object)
frame["note"] = pd.Series(["x", pd.NA], dtype=object)
dipper.answer(table=frame)
"""
    _calls, end = _run(code, [], tmp_path)
    assert end.error is None
    assert end.table is not None
    assert {column.name: column.type for column in end.table.columns} == {
        "at": "time",
        "flag": "boolean",
        "mixed": "time",
        "note": "string",
    }
    assert end.table.rows == [
        {"at": "2026-11-20T00:00:00", "flag": True, "mixed": "2026-11-20", "note": "x"},
        {"at": None, "flag": None, "mixed": None, "note": None},
    ]


@pytest.mark.parametrize(
    ("table", "rows"),
    [
        (
            "frame.groupby('channel')[['sales']].sum()",
            [{"channel": "pos", "sales": 4}, {"channel": "web", "sales": 3}],
        ),
        (
            "frame.groupby(['channel', 'day'])[['sales']].sum().head(2)",
            [{"channel": "pos", "day": 2, "sales": 4}, {"channel": "web", "day": 1, "sales": 1}],
        ),
        (
            "frame.groupby([frame['day'], frame['day'] * 10])[['sales']].sum()",
            [{"day": 1, "day 2": 10, "sales": 1}, {"day": 2, "day 2": 20, "sales": 6}],
        ),
        (
            "pd.concat([frame.head(1)], keys=['now'], names=['period'])",
            [{"period": "now", "channel": "web", "day": 1, "sales": 1}],
        ),
        (
            "frame.set_index('channel').head(1).set_axis(pd.CategoricalIndex(['a', 'b']), axis=1)",
            [{"channel": "web", "a": 1, "b": 1}],
        ),
        (
            "frame.set_index('channel', drop=False).head(1)",
            [{"channel": "web", "day": 1, "sales": 1}],
        ),
        ("frame.head(1)", [{"channel": "web", "day": 1, "sales": 1}]),
    ],
    ids=[
        "group",
        "two levels",
        "two levels of one name",
        "one level named",
        "categorical columns",
        "index kept as a column",
        "unnamed",
    ],
)
def test_a_table_keeps_the_labels_in_a_named_index(
    table: str, rows: list[dict[str, JsonValue]], tmp_path: Path
) -> None:
    code = f"""
import pandas as pd
import dipper

frame = pd.DataFrame({{"channel": ["web", "web", "pos"], "day": [1, 2, 2], "sales": [1, 2, 4]}})
dipper.answer(table={table})
"""
    _calls, end = _run(code, [], tmp_path)
    assert end.error is None
    assert end.table is not None
    assert end.table.rows == rows
    assert [column.name for column in end.table.columns] == list(rows[0])


def test_a_text_enum_in_a_table_keeps_its_value(tmp_path: Path) -> None:
    code = """
from enum import Enum
import dipper

class Channel(str, Enum):
    WEB = "web"

dipper.answer(table=[{"channel": Channel.WEB}])
"""
    _calls, end = _run(code, [], tmp_path)
    assert end.table is not None
    assert end.table.rows == [{"channel": "web"}]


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


@pytest.mark.parametrize(
    ("last", "error"),
    [
        ("dipper.answer(5)", "TypeError: dipper.answer takes text, not int.\n"),
        ("dipper.answer({'a': 1})", "TypeError: dipper.answer takes text, not dict.\n"),
        ("raise ValueError('\\ud83d')", "ValueError: ?\n"),
        ("raise SystemExit([1])", "The script exited with [1].\n"),
    ],
)
def test_an_odd_end_keeps_what_the_script_printed(last: str, error: str, tmp_path: Path) -> None:
    _calls, end = _run(f"import dipper\nprint('work')\n{last}\n", [], tmp_path)
    assert end.printed == "work\n"
    assert end.answer is None
    assert (end.error or "").endswith(error)


def test_half_an_emoji_becomes_a_question_mark(tmp_path: Path) -> None:
    code = r"""
import dipper
print("\ud83d")
dipper.answer("a\ud83d", table=[{"b\ud83d": "c\ud83d"}])
"""
    _calls, end = _run(code, [], tmp_path)
    assert end.printed == "?\n"
    assert end.answer == "a?"
    assert end.table is not None
    assert end.table.rows == [{"b?": "c?"}]
    assert end.error is None


def test_the_traceback_starts_at_the_script(tmp_path: Path) -> None:
    _calls, end = _run("def f():\n    return 1 / 0\n\nf()\n", [], tmp_path)
    assert end.error is not None
    assert end.error.startswith("The script stopped with an error.\nTraceback")
    assert "runpy" not in end.error
    assert "bridge.py" not in end.error
    assert end.error.endswith("ZeroDivisionError: division by zero\n")


@pytest.mark.parametrize(
    "quiet", ["logging.disable(logging.CRITICAL)", "logging.config.dictConfig({'version': 1})"]
)
def test_a_script_that_quiets_logging_still_ends_with_its_error(quiet: str, tmp_path: Path) -> None:
    code = f"import logging.config\n{quiet}\nraise ValueError('boom')\n"
    _calls, end = _run(code, [], tmp_path)
    assert (end.error or "").endswith("ValueError: boom\n")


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


def test_each_thread_gets_the_answer_to_its_own_call() -> None:
    from_run, to_dipper = os.pipe()
    from_dipper, to_run = os.pipe()

    def echo() -> None:
        with os.fdopen(from_run) as calls, os.fdopen(to_run, "w") as replies:
            for line in calls:
                result = Call.model_validate_json(line).input
                replies.write(json.dumps({"envelope": {"ok": True, "result": result}}) + "\n")
                replies.flush()

    wrong: list[JsonValue] = []
    finished: list[int] = []

    def ask(thread: int) -> None:
        for number in range(25):
            asked: dict[str, JsonValue] = {"thread": thread, "number": number}
            answered = client.call("app.list", asked)
            if answered != asked:
                wrong.append(answered)
        finished.append(thread)

    # Daemons with a join limit, so a swapped answer fails the test instead of hanging it.
    dipper = Thread(target=echo, daemon=True)
    dipper.start()
    with os.fdopen(from_dipper) as reader, os.fdopen(to_dipper, "w") as writer:
        client.connect(Pipe(reader, writer))
        threads = [Thread(target=ask, args=(n,), daemon=True) for n in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=5)
        assert wrong == []
        assert sorted(finished) == list(range(8))
    dipper.join(timeout=5)
