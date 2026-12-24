"""An answer that isn't the list a source asked for fails the load, whichever
table asked: read as an empty page, it would clear a snapshot, or let a window
pass as read."""

from io import BytesIO
from pathlib import Path

import pytest
import requests
from requests.adapters import HTTPAdapter

from analytics_ingestion.client import client_config
from analytics_ingestion.defs.sources import configured_source
from analytics_ingestion.fairing.source import FAIRING
from analytics_ingestion.gorgias import source as gorgias
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.registry import default_registry
from tests.duckdb_reads import source_rows
from tests.no_sleep import no_sleep
from tests.source_environment import write_environment
from tests.test_prune import WINDOW

ANSWERS = {
    "/api/questions": b'{"data": [{"id": 1, "prompt": "How?"}], "next": null}',
    "/api/responses": b'{"data": [], "next": null}',
}
ERROR = b'{"message": "access suspended"}'


@pytest.fixture
def answers(monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    """The body each path answers, always with status 200; the rest answer an
    error."""
    found: dict[str, bytes] = {}

    def send(
        _: HTTPAdapter, request: requests.PreparedRequest, **__: object
    ) -> requests.Response:
        response = requests.Response()
        response.status_code = 200
        response.request = request
        response.url = request.url or ""
        response.raw = BytesIO(found.get(request.path_url.partition("?")[0], ERROR))
        return response

    monkeypatch.setattr(HTTPAdapter, "send", send)
    return found


def test_a_snapshot_keeps_its_rows_when_an_error_answers_200(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, answers: dict[str, bytes]
) -> None:
    env = write_environment(monkeypatch, tmp_path)
    answers.update(ANSWERS)
    _ = load(FAIRING, env, WINDOW, ["questions", "responses"])
    answers.clear()

    for table in ("questions", "responses"):
        with pytest.raises(Exception, match="answered without a list of data"):
            _ = load(FAIRING, env, WINDOW, [table])

    assert source_rows(tmp_path, "fairing", "select id from raw_fairing.questions") == [
        ("1",)
    ]


# Extensiv signs in first and checks each page's count (test_extensiv_source).
@pytest.mark.parametrize(
    "name",
    ["fairing", "gorgias", "loop_returns", "okendo", "postscript", "rivo", "roster"],
)
@pytest.mark.usefixtures("answers")
def test_every_list_refuses_an_error_that_answers_200(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, name: str
) -> None:
    monkeypatch.setattr(gorgias, "sleep", no_sleep)
    env = write_environment(monkeypatch, tmp_path)
    source = configured_source(
        client_config(), env, default_registry().declarations[name], None
    )
    # Roster's rewards are read and counted by their own reader.
    tables = [t.name for t in source.tables if t.name != "referral_rewards"]
    assert tables
    for table in tables:
        with pytest.raises(Exception, match="answered without a list of"):
            _ = load(source, env, WINDOW, [table])
