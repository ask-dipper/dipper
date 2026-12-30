"""A function's run: its source and tables come in on the pipe, and its parts go back."""

import io
import json
from pathlib import Path

from dipper_data_core.sandbox.bridge import run
from dipper_data_core.sandbox.function_run import MOST_ROWS, Given, Returned, execute
from dipper_data_core.sandbox.pipe import Call, End
from pydantic import JsonValue, TypeAdapter

CODE = "from dipper_data_core.sandbox.function_run import main\nmain()\n"
SALES = {
    "columns": [
        {"name": "orders.day", "title": "Day", "type": "time"},
        {"name": "orders.sales", "title": "Sales", "type": "number"},
        {"name": "orders.channel", "title": "Channel", "type": "string"},
    ],
    "values": [["2026-01-01T00:00:00.000", "2026-01-02T00:00:00.000"], [10, None], ["web", None]],
}


def _end(scratch: Path, name: str, functions: dict[str, str], **given: object) -> End:
    start = {"code": CODE, "functions": functions, "given": {"name": name, **given}}
    reader, writer = io.StringIO(json.dumps(start) + "\n"), io.StringIO()
    run(reader, writer, scratch)
    return End.model_validate_json(writer.getvalue().splitlines()[-1])


def _run(scratch: Path, name: str, functions: dict[str, str], **given: object) -> Returned:
    done = _end(scratch, name, functions, **given).done
    assert done.error is None
    assert done.answer is not None
    return Returned.model_validate_json(done.answer)


KINDS = """
import numpy as np
import pandas as pd

RETURNS = {"rows": ["kind"]}

def run(data: pd.DataFrame, times: int = 2):
    return {
        "summary": "Done.",
        "warnings": ["Careful."],
        "total": np.float64(data["orders.sales"].sum() * times),
        "nothing": float("nan"),
        "kinds": [str(kind) for kind in data.dtypes],
        "rows": data.assign(kind="x", when=pd.NaT),
    }
"""


def test_tables_arrive_typed_and_results_leave_by_kind(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        "workspace.kinds",
        {"workspace.kinds": KINDS},
        tables={"data": SALES},
        params={"times": 3},
    )
    assert (result.summary, result.warnings) == ("Done.", ["Careful."])
    kinds = result.values["kinds"]
    assert isinstance(kinds, list)
    assert "datetime64" in str(kinds[0])
    assert kinds[1:] == ["float64", "object"]
    assert result.values["total"] == 30
    assert result.values["nothing"] is None
    rows = result.tables["rows"]
    assert [column.type for column in rows.columns[:3]] == ["time", "number", "string"]
    assert rows.rows[1]["orders.sales"] is None
    assert rows.rows[1]["when"] is None


def test_functions_call_each_other_and_the_ones_dipper_ships(tmp_path: Path) -> None:
    double = "def run(x: int) -> int:\n    return x * 2\n"
    pipeline = """
import dipper
import pandas as pd

def run(x: int):
    data = pd.DataFrame({"part": ["a", "a"], "when": ["1", "2"], "v": [x, 0]})
    data["v"] = dipper.function("workspace.double")(data["v"])
    change = dipper.function("builtins.stats.explain_change")
    return change(data, value="v", part="part", period="when")
"""
    sources = {"workspace.double": double, "workspace.pipeline": pipeline}
    result = _run(tmp_path, "workspace.pipeline", sources, params={"x": 4})
    assert result.values["change"] == -8


def _problem(scratch: Path, source: str, **given: object) -> str:
    result = _run(scratch, "workspace.f", {"workspace.f": source}, **given)
    assert result.problem is not None
    return result.problem


def test_arguments_that_do_not_fit_say_what_the_function_takes(tmp_path: Path) -> None:
    source = "def run(days: int, name: str = 'x'):\n    return days\n"
    problem = _problem(tmp_path, source, params={"days": "soon", "extra": 1})
    assert "days: Input should be a valid integer" in problem
    assert "extra: Unexpected keyword argument" in problem
    assert "run(days: int, name: str = 'x')" in problem


def test_what_a_function_returns_has_to_match_what_it_says(tmp_path: Path) -> None:
    source = (
        "import pandas as pd\nRETURNS = {'result': ['a', 'b']}\n"
        "def run():\n    return pd.DataFrame({'a': [1]})\n"
    )
    assert "RETURNS lists b in result" in _problem(tmp_path, source)


def test_a_function_that_did_not_come_along(tmp_path: Path) -> None:
    source = "import dipper\ndef run():\n    return dipper.function('work' + 'space.g')()\n"
    assert "Write its full name out" in _problem(tmp_path, source)
    shipped = "import dipper\ndef run():\n    return dipper.function('builtins.stats.nope')()\n"
    assert "Dipper ships no function named builtins.stats.nope" in _problem(tmp_path, shipped)


def test_a_check_loads_the_file_without_running_it(tmp_path: Path) -> None:
    source = "def run():\n    raise RuntimeError('ran')\n"
    assert _run(tmp_path, "workspace.f", {"workspace.f": source}, check=True).problem is None
    assert "has no run function" in _problem(tmp_path, "x = 1\n", check=True)


def test_a_mistake_in_the_file_shows_its_line(tmp_path: Path) -> None:
    error = _end(tmp_path, "workspace.f", {"workspace.f": "def run():\n    return 1 / 0\n"})
    assert error.done.error is not None
    assert 'File "workspace.f.py", line 2, in run' in error.done.error
    assert "ZeroDivisionError" in error.done.error
    assert "function_run.py" not in error.done.error


def test_a_file_that_is_not_python_is_shown_where_it_breaks(tmp_path: Path) -> None:
    error = _end(tmp_path, "workspace.f", {"workspace.f": "def run():\n    boom(\n"})
    assert error.done.error is not None
    assert 'File "workspace.f.py", line 2' in error.done.error
    assert "function_run.py" not in error.done.error


def test_a_long_table_comes_back_in_part_and_says_so(tmp_path: Path) -> None:
    source = "import pandas as pd\ndef run():\n    return pd.DataFrame({'a': range(10_500)})\n"
    result = _run(tmp_path, "workspace.f", {"workspace.f": source})
    assert len(result.tables["result"].rows) == MOST_ROWS
    assert "10,500 rows" in result.warnings[0]


def test_a_built_in_runs_from_its_name_alone(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        "builtins.stats.trend",
        {},
        tables={"data": SALES},
        params={"value": "orders.sales", "time": "orders.day"},
    )
    assert result.problem == (
        "orders.sales has rows with no value. Filter them out, or choose a longer period."
    )


def test_dipper_and_python_agree_on_what_a_run_sends_and_returns() -> None:
    """The commands' own tests use the same file (packages/core/src/functions/run.test.ts)."""
    file = Path(__file__).parent / "fixtures/function-contract.json"
    contract = TypeAdapter(dict[str, JsonValue]).validate_json(file.read_text())
    result = execute(Given.model_validate(contract["given"]))
    assert result.model_dump(mode="json") == contract["returned"]


CAMPAIGNS = """
import dipper

def run():
    mail = dipper.http("mail")
    names, path = [], "/campaigns"
    while path:
        found = mail.get(path, params={"size": 2, "after": None, "status": ["sent", "live"]})
        names += [each["name"] for each in found.json()["data"]]
        path = found.json()["next"]
    late = mail.post("/reports/search", json={"days": 7}, headers={"revision": "2026-01"})
    return {"names": names, "late": [late.status, late.ok, late.text, late.headers["retry-after"]]}
"""


def _answer(text: str, status: int = 200, **headers: str) -> str:
    result = {"status": status, "headers": headers, "text": text}
    return json.dumps({"envelope": {"ok": True, "result": result}})


def test_a_function_reads_an_outside_api_through_dipper(tmp_path: Path) -> None:
    start = {
        "code": CODE,
        "functions": {"workspace.campaigns": CAMPAIGNS},
        "given": {"name": "workspace.campaigns"},
    }
    following = "https://api.mail.example/v1/campaigns?page=2"
    lines = [
        json.dumps(start),
        _answer(json.dumps({"data": [{"name": "Spring"}], "next": following})),
        _answer(json.dumps({"data": [{"name": "Fall"}], "next": None})),
        _answer("slow down", 429, **{"retry-after": "5"}),
    ]
    reader, writer = io.StringIO("\n".join(lines) + "\n"), io.StringIO()
    run(reader, writer, tmp_path)
    *asked, end = writer.getvalue().splitlines()
    done = End.model_validate_json(end).done
    assert done.error is None
    assert done.answer is not None
    returned = Returned.model_validate_json(done.answer)
    assert returned.values == {
        "names": ["Spring", "Fall"],
        "late": [429, False, "slow down", "5"],
    }
    params: JsonValue = {"size": 2, "status": ["sent", "live"]}
    page: dict[str, JsonValue] = {"connection": "mail", "method": "GET", "params": params}
    assert [Call.model_validate_json(line) for line in asked] == [
        Call(call="connection.request", input={**page, "path": "/campaigns"}),
        Call(call="connection.request", input={**page, "path": following}),
        Call(
            call="connection.request",
            input={
                "connection": "mail",
                "method": "POST",
                "path": "/reports/search",
                "json": {"days": 7},
                "headers": {"revision": "2026-01"},
            },
        ),
    ]


TICKETS = """
import dipper

def run():
    desk = dipper.mcp("helpdesk")
    found = desk.call("search_tickets", {"query": "late"}).json()
    said = [desk.call("ticket", {"id": each}).text for each in found["ids"]]
    return {"found": found["ids"], "said": said}
"""


def test_a_function_reads_through_an_mcp_server(tmp_path: Path) -> None:
    start = {
        "code": CODE,
        "functions": {"workspace.tickets": TICKETS},
        "given": {"name": "workspace.tickets"},
    }

    def reply(text: str, data: JsonValue = None) -> str:
        return json.dumps({"envelope": {"ok": True, "result": {"text": text, "data": data}}})

    lines = [json.dumps(start), reply("Two", {"ids": [1, 2]}), reply("Late"), reply("Lost")]
    reader, writer = io.StringIO("\n".join(lines) + "\n"), io.StringIO()
    run(reader, writer, tmp_path)
    *asked, end = writer.getvalue().splitlines()
    done = End.model_validate_json(end).done
    assert done.error is None
    assert done.answer is not None
    returned = Returned.model_validate_json(done.answer)
    assert returned.values == {"found": [1, 2], "said": ["Late", "Lost"]}
    assert [Call.model_validate_json(line).input["tool"] for line in asked] == [
        "search_tickets",
        "ticket",
        "ticket",
    ]


PAUSE = """
import dipper

def run():
    ads = dipper.http("ads")
    told = [
        ads.patch("/ads/1", json={"status": "PAUSED"}),
        ads.post("/notes", json={"text": "Paused"}),
        ads.put("/ads/2", params={"live": False}),
        ads.delete("/ads/3"),
    ]
    return {"told": told}
"""


def test_a_change_waits_and_has_no_answer(tmp_path: Path) -> None:
    start = {
        "code": CODE,
        "functions": {"workspace.pause": PAUSE},
        "given": {"name": "workspace.pause"},
    }
    held = json.dumps({"envelope": {"ok": True, "result": {"held": True}}})
    reader, writer = io.StringIO("\n".join([json.dumps(start), *[held] * 4]) + "\n"), io.StringIO()
    run(reader, writer, tmp_path)
    *asked, end = writer.getvalue().splitlines()
    done = End.model_validate_json(end).done
    assert done.error is None
    assert done.answer is not None
    assert Returned.model_validate_json(done.answer).values == {"told": [None] * 4}
    sent = [Call.model_validate_json(line).input for line in asked]
    assert [(each["method"], each["path"]) for each in sent] == [
        ("PATCH", "/ads/1"),
        ("POST", "/notes"),
        ("PUT", "/ads/2"),
        ("DELETE", "/ads/3"),
    ]
    assert sent[0]["json"] == {"status": "PAUSED"}


REPLY = """
import dipper

def run():
    return {"told": dipper.mcp("helpdesk").change("reply_ticket", {"text": "Hi"})}
"""


def test_a_tools_change_waits_and_has_no_answer(tmp_path: Path) -> None:
    start = {
        "code": CODE,
        "functions": {"workspace.reply": REPLY},
        "given": {"name": "workspace.reply"},
    }
    held = json.dumps({"envelope": {"ok": True, "result": {"held": True}}})
    reader, writer = io.StringIO(f"{json.dumps(start)}\n{held}\n"), io.StringIO()
    run(reader, writer, tmp_path)
    asked, end = writer.getvalue().splitlines()
    done = End.model_validate_json(end).done
    assert done.error is None
    assert done.answer is not None
    assert Returned.model_validate_json(done.answer).values == {"told": None}
    assert Call.model_validate_json(asked) == Call(
        call="mcp.change",
        input={"server": "helpdesk", "tool": "reply_ticket", "arguments": {"text": "Hi"}},
    )
