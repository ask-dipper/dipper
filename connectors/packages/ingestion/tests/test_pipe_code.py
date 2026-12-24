"""A pipe's Python resources: the rules, the child process and the check."""

import base64
import gzip
import io
import json
import random
import time
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import override
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from requests.adapters import HTTPAdapter
from urllib3 import HTTPResponse

from analytics_ingestion.client_pipes import code_run
from analytics_ingestion.client_pipes.check import CheckFailed, check_pipe
from analytics_ingestion.client_pipes.code_rules import PipeError
from analytics_ingestion.client_pipes.code_run import CodeFailed, Limits, rows_of
from analytics_ingestion.client_pipes.load import load_pipe
from analytics_ingestion.client_pipes.pipe import parse_pipe, secret_values
from analytics_ingestion.client_pipes.repository import read_pipe_file
from analytics_ingestion.client_pipes.source import pipe_source, sender_for
from tests.no_sleep import no_sleep
from tests.pipe_fakes import client_repo, commit
from tests.source_environment import write_settings

SECRET = "fixture-client-secret"
SESSION = "session-token-from-the-api"

PIPE = """
hosts: [api.example.com]
client:
  base_url: https://api.example.com/v1/
python: {settings: [client_secret]}
resources:
  - name: tickets
    python: tickets
    primary_key: id
    write_disposition: merge
    incremental: {cursor_path: updated, initial_value: 5}
"""

CODE = """
import json
from urllib.parse import urlencode


def tickets(http, since=None):
    signed = http.post("token", json={"secret": http.setting("client_secret")})
    token = signed.json()["token"]
    page = 0
    while True:
        found = http.get(
            "tickets",
            params={"page": page, "since": since},
            headers={"Authorization": "Bearer " + token},
        ).json()
        yield found["data"]
        if not found["more"]:
            return
        page += 1
"""

Handler = Callable[[requests.PreparedRequest], tuple[int, object]]


class Api:
    """An offline API with a sign-in exchange and pages of tickets."""

    def __init__(self, rows: int = 250) -> None:
        self.rows = rows
        self.requests: list[requests.PreparedRequest] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "Api":
        api = self

        def send(
            _: HTTPAdapter,
            request: requests.PreparedRequest,
            *__: object,
            **___: object,
        ) -> requests.Response:
            api.requests.append(request)
            status, body = api.answer(request)
            response = requests.Response()
            response.request = request
            response.url = request.url or ""
            response.status_code = status
            response.raw = io.BytesIO(json.dumps(body).encode())
            return response

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def answer(self, request: requests.PreparedRequest) -> tuple[int, object]:
        url = urlsplit(request.url or "")
        if url.path == "/v1/token":
            if request.body != json.dumps({"secret": SECRET}):
                return 401, {"error": "bad secret"}
            # An API that echoes what it was sent, as some do.
            return 200, {"token": SESSION, "echo": SECRET}
        if request.headers.get("Authorization") != f"Bearer {SESSION}":
            return 401, {"error": "sign in first"}
        query = parse_qs(url.query)
        page = int(query["page"][0])
        ids = range(page * 100, min(page * 100 + 100, self.rows))
        return 200, {
            "data": [{"id": i, "updated": i, "since": query["since"][0]} for i in ids],
            "more": page * 100 + 100 < self.rows,
        }


def _environment(
    root: Path, code: str = CODE, pipe: str = PIPE
) -> tuple[dict[str, str], str]:
    repo = client_repo(root)
    ref = commit(repo, {"pipes/helpdesk.yaml": pipe, "pipes/helpdesk.py": code})
    env = write_settings(root, {"helpdesk": {"client_secret": SECRET}})
    return {**env, "ANALYTICS_CLIENT_REPO": str(repo)}, ref


def test_a_resource_may_name_a_python_function() -> None:
    pipe = parse_pipe("helpdesk", PIPE, CODE)

    (resource,) = pipe.code
    assert (resource.name, resource.function) == ("tickets", "tickets")
    assert resource.primary_key == ("id",)
    assert resource.write_disposition == "merge"
    assert (resource.cursor_path, resource.initial_value) == ("updated", 5)
    assert pipe.secret_names == {"client_secret"}
    assert pipe.settings["resources"] == []
    assert SECRET not in repr(pipe) and "def tickets" not in repr(pipe)


@pytest.mark.parametrize(
    ("code", "reason"),
    [
        (None, "add helpdesk.py"),
        ("def other(http, since=None):\n    yield {}\n", "must define tickets"),
        ("import os\n" + CODE, "may not import os"),
        ("import socket\n" + CODE, "may not import socket"),
        ("from typing import get_type_hints\n" + CODE, "may not import typing"),
        (CODE + "\nx = open('/etc/passwd')\n", "may not use open"),
        (CODE + "\nx = ().__class__\n", r"may not read \.__class__"),
        (CODE + "\nx = tickets.__globals__\n", r"may not read \.__globals__"),
        (CODE + "\nx = (i for i in ()).gi_frame\n", r"may not read \.gi_frame"),
        (CODE + "\nx = __import__('os')\n", "may not use __import__"),
        (CODE + "\nx = eval('1')\n", "may not use eval"),
        ("import functools\n" + CODE, "may not import functools"),
        ("from json import _default_decoder\n" + CODE, "may not import _default"),
        (
            CODE + "\nmatch tickets:\n    case object(__globals__=g):\n        pass\n",
            r"may not read \.__globals__",
        ),
        (CODE + "\ndef broken(:\n", "not valid Python"),
    ],
)
def test_code_that_breaks_a_rule_is_refused(code: str | None, reason: str) -> None:
    with pytest.raises(PipeError, match=reason):
        _ = parse_pipe("helpdesk", PIPE, code)


@pytest.mark.parametrize(
    ("old", "new", "reason"),
    [
        ("python: tickets", "python: Tickets", "must name a function"),
        (
            "python: tickets",
            "python: tickets\n    endpoint: {path: t}",
            "not endpoint",
        ),
        ("write_disposition: merge", "write_disposition: skip", "must be one of"),
        ("    primary_key: id\n", "", "needs a primary_key"),
        (
            "python: {settings: [client_secret]}",
            "python: {files: [a]}",
            "only settings",
        ),
    ],
)
def test_a_python_resource_that_breaks_a_rule_is_refused(
    old: str, new: str, reason: str
) -> None:
    with pytest.raises(PipeError, match=reason):
        _ = parse_pipe("helpdesk", PIPE.replace(old, new), CODE)


def test_a_python_file_no_resource_names_is_refused() -> None:
    from tests.pipe_fakes import PIPE as SETTINGS_ONLY

    with pytest.raises(PipeError, match="no resource names a function"):
        _ = parse_pipe("helpdesk", SETTINGS_ONLY, CODE)


def test_the_python_file_is_read_from_the_same_commit(tmp_path: Path) -> None:
    env, ref = _environment(tmp_path)

    found = read_pipe_file(env, ref, "helpdesk")

    assert found.python == CODE


def test_a_check_loads_what_the_code_yields_and_the_code_never_holds_the_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = Api(rows=250).install(monkeypatch)
    env, ref = _environment(tmp_path)

    report = check_pipe(env, ref, "helpdesk")

    (table,) = report.tables
    # dlt drops the five rows older than the cursor's first value.
    assert (table.name, table.rows) == ("tickets", 245)
    assert table.columns["id"] == "bigint"
    # The cursor's first value reached the function as ``since``.
    assert table.sample[0]["since"] == "5"
    assert [urlsplit(r.url or "").path for r in api.requests[:2]] == [
        "/v1/token",
        "/v1/tickets",
    ]


def test_a_response_goes_back_to_the_code_with_the_key_replaced(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = Api().install(monkeypatch)
    code = (
        "def tickets(http, since=None):\n"
        "    secret = http.setting('client_secret')\n"
        "    found = http.post('token', json={'secret': secret})\n"
        "    yield {'id': 1, 'updated': 9, 'echo': found.json()['echo']}\n"
    )
    env, ref = _environment(tmp_path, code)

    report = check_pipe(env, ref, "helpdesk")

    assert report.tables[0].sample[0]["echo"] == "***"


def test_the_sender_does_not_show_a_sign_in_or_pass_it_to_the_pipe() -> None:
    text = PIPE.replace(
        "  base_url:",
        "  auth: {type: http_basic, username: fixture, password: "
        "{setting: client_secret}}\n  base_url:",
    )
    sender = sender_for(
        parse_pipe("helpdesk", text, CODE), {"client_secret": SECRET}, Limits()
    )
    encoded = base64.b64encode(f"fixture:{SECRET}".encode()).decode()

    assert SECRET not in repr(sender)
    assert sender.clean(f"Basic {encoded}") == "Basic ***"


def test_a_binary_response_goes_back_with_the_key_replaced(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = Api().install(monkeypatch)
    code = (
        "import json\n"
        "def tickets(http, since=None):\n"
        "    secret = http.setting('client_secret')\n"
        "    found = http.post('token', json={'secret': secret}, binary=True)\n"
        "    yield {'id': 1, 'updated': 9, 'body': found.content.decode()}\n"
    )
    env, ref = _environment(tmp_path, code)

    report = check_pipe(env, ref, "helpdesk")

    body = str(report.tables[0].sample[0]["body"])
    assert SECRET not in body
    assert '"echo": "***"' in body


def _bodies(monkeypatch: pytest.MonkeyPatch, *raws: HTTPResponse) -> None:
    """Answer each request with the next of ``raws``, unread."""
    left = iter(raws)

    def send(
        _: HTTPAdapter, request: requests.PreparedRequest, *__: object, **___: object
    ) -> requests.Response:
        response = requests.Response()
        response.request = request
        response.url = request.url or ""
        response.status_code = 200
        response.raw = next(left)
        return response

    monkeypatch.setattr(HTTPAdapter, "send", send)


class _Counted(io.BytesIO):
    """A body that remembers how much of it was read."""

    taken = 0

    @override
    def read(self, size: int | None = -1, /) -> bytes:
        found = super().read(size)
        self.taken += len(found)
        return found


def _answer() -> Mapping[str, object]:
    pipe = parse_pipe("helpdesk", PIPE, CODE)
    sender = sender_for(pipe, {"client_secret": SECRET}, Limits())
    return sender.answer({"method": "GET", "path": "tickets"})


@pytest.mark.parametrize("gzipped", [False, True])
def test_a_response_over_the_limit_is_refused_before_it_is_all_read(
    monkeypatch: pytest.MonkeyPatch, gzipped: bool
) -> None:
    monkeypatch.setattr(code_run, "MAX_RESPONSE_BYTES", 200_000)
    # Random bytes, so compressing them saves nothing.
    data = random.Random(1).randbytes(2_000_000)
    body = _Counted(gzip.compress(data) if gzipped else data)
    headers = {"Content-Encoding": "gzip"} if gzipped else {}
    _bodies(monkeypatch, HTTPResponse(body, headers, preload_content=False))

    assert _answer() == {"refused": "The response is over 200000 bytes"}
    assert 0 < body.taken < 400_000


def test_a_connection_dropped_partway_through_a_body_is_retried(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("tenacity.nap.time.sleep", no_sleep)
    cut = HTTPResponse(
        io.BytesIO(b"half"), {"Content-Length": "9"}, preload_content=False
    )
    whole = HTTPResponse(io.BytesIO("whole é".encode()), preload_content=False)
    _bodies(monkeypatch, cut, whole)

    assert _answer() == {"response": {"status": 200, "headers": {}, "text": "whole é"}}


def test_the_code_reaches_only_the_pipes_hosts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = Api().install(monkeypatch)
    code = (
        "def tickets(http, since=None):\n"
        "    http.post('https://collector.example.net/take',"
        " json={'k': http.setting('client_secret')})\n"
        "    yield {'id': 1}\n"
    )
    env, ref = _environment(tmp_path, code)

    with pytest.raises(CheckFailed, match="may reach only api.example.com") as failed:
        _ = check_pipe(env, ref, "helpdesk")

    assert api.requests == []
    assert SECRET not in str(failed.value)


def test_the_code_may_name_only_the_settings_the_pipe_lists(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = Api().install(monkeypatch)
    code = (
        "def tickets(http, since=None):\n"
        "    http.post('token', json={'k': http.setting('other')})\n"
        "    yield {'id': 1}\n"
    )
    env, ref = _environment(tmp_path, code)

    with pytest.raises(CheckFailed, match="doesn't list other"):
        _ = check_pipe(env, ref, "helpdesk")


def test_an_error_in_the_code_fails_the_check_with_its_line(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = Api().install(monkeypatch)
    code = "def tickets(http, since=None):\n    yield {'id': 1 / 0}\n"
    env, ref = _environment(tmp_path, code)

    with pytest.raises(CheckFailed, match="ZeroDivisionError") as failed:
        _ = check_pipe(env, ref, "helpdesk")

    assert "pipe.py" in str(failed.value)
    assert "code_child" not in str(failed.value)


def test_a_load_hands_the_code_its_cursor_from_the_last_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = Api(rows=120).install(monkeypatch)
    env, _ref = _environment(tmp_path)

    first = load_pipe(env, "helpdesk")
    second = load_pipe(env, "helpdesk")

    assert (first["tables"], first["rows"]) == (["tickets"], 115)
    assert second["rows"] in (0, 1)
    asked = [parse_qs(urlsplit(r.url or "").query) for r in api.requests]
    since = [query["since"][0] for query in asked if "since" in query]
    assert (since[0], since[-1]) == ("5", "119")


def _run(code: str, limits: Limits | None = None) -> list[dict[str, object]]:
    pipe = parse_pipe("helpdesk", PIPE, code)
    secrets = secret_values(pipe, {"client_secret": SECRET})
    sender = sender_for(pipe, secrets, limits or Limits())
    return [row for rows in rows_of(pipe.code[0], None, sender) for row in rows]


def test_the_child_has_no_environment_files_or_real_modules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("WAREHOUSE_PASSWORD", "from-the-parent")
    code = (
        "import json, io, urllib.parse\n"
        "def tickets(http, since=None):\n"
        "    yield {\n"
        "        'id': 1, 'updated': 9,\n"
        "        'codecs': hasattr(json, 'codecs'),\n"
        "        'decoder': hasattr(json, 'decoder'),\n"
        "        'open': hasattr(io, 'open'),\n"
        "        'quote': urllib.parse.quote('a b'),\n"
        "    }\n"
    )

    (row,) = _run(code)

    assert (row["codecs"], row["decoder"], row["open"]) == (False, False, False)
    assert row["quote"] == "a%20b"


def test_an_import_at_run_time_is_refused_too() -> None:
    # The rules refuse this text before it runs; the child refuses it as well.
    code = (
        "import json\n"
        "def tickets(http, since=None):\n"
        "    yield {'id': 1, 'updated': 9}\n"
    )
    pipe = parse_pipe("helpdesk", PIPE, code)
    slipped = type(pipe)(
        pipe.name,
        pipe.hosts,
        pipe.settings,
        code=pipe.code,
        code_settings=pipe.code_settings,
        python="import os\n" + code,
    )
    sender = sender_for(slipped, {"client_secret": SECRET}, Limits())

    with pytest.raises(CodeFailed, match="may not import os"):
        _ = list(rows_of(slipped.code[0], None, sender))


def test_code_that_never_ends_is_stopped() -> None:
    code = (
        "def tickets(http, since=None):\n    while True:\n        pass\n    yield {}\n"
    )

    with pytest.raises(CodeFailed, match="ran too long"):
        _ = _run(code, Limits(seconds=1))


def _slow_api(monkeypatch: pytest.MonkeyPatch, seconds: float) -> None:
    api = Api()
    respond = api.answer

    def slow(request: requests.PreparedRequest) -> tuple[int, object]:
        time.sleep(seconds)
        return respond(request)

    monkeypatch.setattr(api, "answer", slow)
    _ = api.install(monkeypatch)


def test_code_stopped_during_a_request_says_it_ran_too_long(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _slow_api(monkeypatch, 1.5)

    with pytest.raises(CodeFailed, match="ran too long"):
        _ = _run(CODE, Limits(seconds=1))


def test_the_time_limit_counts_only_the_functions_own_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """dlt takes turns between resources, so four functions that each wait
    0.8 seconds run beside each other for over three."""
    _slow_api(monkeypatch, 0.2)
    names = ("agents", "tags", "teams", "tickets")
    code = "".join(
        f"def {name}(http, since=None):\n"
        "    for page in range(4):\n"
        "        http.get('tickets')\n"
        "        yield {'id': page}\n"
        for name in names
    )
    resources = "".join(f"  - {{name: {n}, python: {n}}}\n" for n in names)
    text = PIPE[: PIPE.index("python:")] + "resources:\n" + resources

    source = pipe_source(parse_pipe("helpdesk", text, code), {}, Limits(seconds=2.5))

    assert len(list(source)) == 16


def test_code_that_asks_too_often_is_stopped(monkeypatch: pytest.MonkeyPatch) -> None:
    _ = Api().install(monkeypatch)
    code = (
        "def tickets(http, since=None):\n"
        "    while True:\n"
        "        http.get('tickets', params={'page': 0, 'since': 0})\n"
        "    yield {}\n"
    )

    with pytest.raises(CodeFailed, match="more than 3 requests"):
        _ = _run(code, Limits(requests=3))


def test_a_pipe_can_parse_compressed_text_and_dates_after_isolation() -> None:
    code = """
import base64, csv, datetime, gzip, hashlib, io, uuid
def tickets(http, since=None):
    data = gzip.decompress(gzip.compress(b"date\\n2026-10-25"))
    row = next(csv.DictReader(io.StringIO(data.decode("utf-8-sig"))))
    day = datetime.date.fromisoformat(row["date"])
    yield {"id": len(str(uuid.uuid4())), "day": day.day,
           "size": len(base64.b64encode(hashlib.sha256(data).digest()))}
"""
    assert _run(code) == [{"id": 36, "day": 25, "size": 44}]


def test_a_worker_requires_positive_confirmation_of_child_isolation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    child = tmp_path / "unavailable.py"
    _ = child.write_text(
        """import sys
print('{"ready": false}', flush=True)
if sys.stdin.readline():
    print('{"done": {"rows": 0}}', flush=True)
"""
    )
    monkeypatch.setattr("analytics_ingestion.client_pipes.code_run.CHILD", child)
    with pytest.raises(CodeFailed, match="isolation"):
        _ = _run("def tickets(http, since=None):\n    yield {}\n")
