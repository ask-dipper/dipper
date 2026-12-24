"""How a pipe's Python reads a response: its size limit and a dropped connection."""

import gzip
import io
import random
from collections.abc import Mapping
from typing import override

import pytest
import requests
from requests.adapters import HTTPAdapter
from urllib3 import HTTPResponse

from analytics_ingestion.client_pipes import code_run
from analytics_ingestion.client_pipes.code_run import Limits
from analytics_ingestion.client_pipes.pipe import parse_pipe
from analytics_ingestion.client_pipes.source import sender_for
from tests.no_sleep import no_sleep
from tests.test_pipe_code import CODE, PIPE, SECRET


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
