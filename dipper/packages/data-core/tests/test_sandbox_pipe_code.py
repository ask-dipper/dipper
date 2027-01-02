"""Test a pipe offline with saved pages under the same rules as Dipper Connectors."""

import io
import json
from typing import TYPE_CHECKING

import pytest
from dipper_data_core.sandbox.bridge import run
from dipper_data_core.sandbox.pipe import End
from dipper_data_core.sandbox.pipe_code import HttpError, PipeCodeError, try_out

if TYPE_CHECKING:
    from pathlib import Path

IMPORTS = ["json", "urllib.parse", "io"]

CODE = """
import json


def tickets(http, since, until):
    secret = http.setting("client_secret")
    token = http.post("token", json={"secret": secret}).json()["token"]
    page = 1
    while True:
        found = http.get(
            "tickets",
            params={"page": page, "since": since, "until": until},
            headers={"Authorization": "Bearer " + token},
        ).json()
        yield found["data"]
        if not found["more"]:
            return
        page += 1
"""

PAGES = [
    {"method": "POST", "path": "token", "json": {"token": "t"}},
    {
        "path": "tickets",
        "params": {"page": 1, "since": "2026-01-01", "until": "2026-01-02"},
        "json": {"data": [{"id": 1, "subject": "Hi", "open": True}], "more": True},
    },
    {
        "path": "/tickets",
        "params": {"page": 2, "since": "2026-01-01", "until": "2026-01-02"},
        "json": {"data": [{"id": 2, "subject": "Bye", "score": 0.5}], "more": False},
    },
]


def _spec(code: str = CODE, **changes: object) -> str:
    spec = {
        "code": code,
        "function": "tickets",
        "pages": PAGES,
        "since": "2026-01-01",
        "until": "2026-01-02",
        "settings": ["client_secret"],
        "imports": IMPORTS,
        **changes,
    }
    return json.dumps(spec)


def _try(code: str = CODE, **changes: object) -> dict[str, object]:
    found: dict[str, object] = json.loads(try_out(_spec(code, **changes)))
    return found


def test_a_function_yields_rows_from_saved_pages() -> None:
    found = _try()
    assert found["rows"] == len(PAGES) - 1
    assert found["columns"] == {
        "id": "bigint",
        "subject": "text",
        "open": "bool",
        "score": "double",
    }
    assert found["sample"] == [
        {"id": 1, "subject": "Hi", "open": True},
        {"id": 2, "subject": "Bye", "score": 0.5},
    ]
    span = '"since": "2026-01-01", "until": "2026-01-02"'
    assert found["requests"] == [
        {"method": "POST", "path": "token", "params": ""},
        {"method": "GET", "path": "tickets", "params": f'{{"page": 1, {span}}}'},
        {"method": "GET", "path": "tickets", "params": f'{{"page": 2, {span}}}'},
    ]


def test_a_request_no_page_answers_stops_the_trial() -> None:
    with pytest.raises(HttpError, match="No saved page answers GET tickets"):
        _try(pages=PAGES[:2])


def test_a_post_goes_only_to_a_path_the_draft_lists_as_reading() -> None:
    base = {"base_url": "https://api.example.com/v1/"}
    assert _try(**base, reads=["/token"])["rows"] == 2
    assert _try(**base, reads=["https://api.example.com/v1/token/"])["rows"] == 2
    with pytest.raises(HttpError, match="can't POST to token"):
        _try(**base, reads=["tokens"])
    code = (
        "def tickets(http, since, until):\n    http.request('DELETE', 'tickets/1')\n    yield {}\n"
    )
    with pytest.raises(HttpError, match="can't send DELETE"):
        _try(**base, reads=[], code=code)


def test_a_setting_the_draft_does_not_list_is_refused() -> None:
    with pytest.raises(HttpError, match="doesn't list client_secret"):
        _try(settings=[])


@pytest.mark.parametrize(
    ("code", "reason"),
    [
        ("import os\n" + CODE, "may not import os"),
        ("import urllib.request\n" + CODE, "may not import urllib.request"),
        (CODE + "\nx = open('/etc/passwd')\n", "may not use open"),
        (CODE + "\nx = tickets.__globals__\n", r"may not read \.__globals__"),
        (CODE + "\nx = (i for i in ()).gi_frame\n", r"may not read \.gi_frame"),
        (
            CODE + "\nmatch tickets:\n    case object(__globals__=g):\n        pass\n",
            r"may not read \.__globals__",
        ),
        ("def other(http, since, until):\n    yield {}\n", "must define tickets"),
        ("def tickets(http, since):\n    yield {}\n", r"tickets\(http, since, until\)"),
        ("def tickets(:\n", "not valid Python"),
    ],
)
def test_code_that_breaks_a_rule_is_refused(code: str, reason: str) -> None:
    with pytest.raises(PipeCodeError, match=reason):
        _try(code)


def test_the_code_gets_public_names_only_and_the_short_builtins() -> None:
    code = (
        "import json, io\n"
        "def tickets(http, since, until):\n"
        "    yield {'codecs': hasattr(json, 'codecs'), 'open': hasattr(io, 'open')}\n"
    )
    assert _try(code)["sample"] == [{"codecs": False, "open": False}]


def test_an_error_in_the_code_is_raised_with_its_line() -> None:
    with pytest.raises(ZeroDivisionError):
        _try("def tickets(http, since, until):\n    yield {'id': 1 / 0}\n")


def test_rows_that_are_not_dicts_are_refused() -> None:
    with pytest.raises(PipeCodeError, match="rows as dicts"):
        _try("def tickets(http, since, until):\n    yield 1\n")


def test_a_trial_runs_as_the_script_dipper_sends_a_code_run(tmp_path: Path) -> None:
    script = "\n".join(
        [
            "import dipper",
            "from dipper_data_core.sandbox.pipe_code import try_out",
            f"dipper.answer(try_out({json.dumps(_spec())}))",
        ]
    )
    reader, writer = io.StringIO(json.dumps({"code": script}) + "\n"), io.StringIO()
    run(reader, writer, tmp_path)
    done = End.model_validate_json(writer.getvalue().splitlines()[-1]).done
    assert done.error is None
    assert done.answer is not None
    assert json.loads(done.answer)["rows"] == len(PAGES) - 1


def test_a_saved_page_may_name_a_parameter_that_is_not_sent() -> None:
    pages = [{"path": "tickets", "params": {"after": None}, "json": [{"id": 1}]}]
    code = (
        "def tickets(http, since, until):\n"
        "    yield http.get('tickets', params={'after': None}).json()\n"
    )
    assert _try(code, pages=pages)["rows"] == 1
