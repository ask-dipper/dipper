"""GCS pagination, generation preconditions and complete binary downloads."""

from io import BytesIO
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit import gcs
from tests.test_http_reasons import Held

OBJ = gcs.Object("test/private?#", "123", 4)


def reply(body: bytes, status: int = 200, generation: str = "123") -> requests.Response:
    response = requests.Response()
    response.status_code = status
    response.headers["x-goog-generation"] = generation
    response.raw = BytesIO(body)
    return response


def serve(monkeypatch: pytest.MonkeyPatch, pages: list[requests.Response]) -> list[str]:
    urls: list[str] = []

    def send(
        _: HTTPAdapter, request: requests.PreparedRequest, **kwargs: object
    ) -> requests.Response:
        assert kwargs["stream"]
        assert request.method == "GET"
        assert str(request.headers["Authorization"]).startswith("Bearer ")
        urls.append(request.url or "")
        return pages.pop(0)

    monkeypatch.setattr(HTTPAdapter, "send", send)
    return urls


def test_read_pages_and_pin_live_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    urls = serve(
        monkeypatch,
        [
            reply(b'{"nextPageToken":"more+"}'),
            reply(
                b'{"items":[{"name":"test/private?#","generation":"123","size":"4"}]}'
            ),
            reply(b"data"),
        ],
    )
    bucket = gcs.Bucket("test-bucket", {"token_uri": "https://elsewhere.invalid"})
    with patch.object(gcs, "service_account_credentials", return_value=Held()) as auth:
        assert list(bucket.list("test/")) == [OBJ]
        with bucket.download(OBJ) as file:
            assert file.read() == b"data"
        auth.assert_called_once_with(
            {"token_uri": gcs.TOKEN}, gcs.SCOPE, "service_account"
        )
    assert file.closed
    assert parse_qs(urlsplit(urls[1]).query)["pageToken"] == ["more+"]
    assert urls[2] == (
        "https://storage.googleapis.com/storage/v1/b/test-bucket/o/"
        "test%2Fprivate%3F%23?alt=media&ifGenerationMatch=123"
    )


@pytest.mark.parametrize(
    "response",
    [
        reply(b"data", 404),
        reply(b"data", 412),
        reply(b"data", 206),
        reply(b"data", generation="999"),
        reply(b"cut"),
        reply(b"extra"),
    ],
)
def test_missing_changed_or_truncated_object(
    monkeypatch: pytest.MonkeyPatch, response: requests.Response
) -> None:
    urls = serve(monkeypatch, [response])
    with (
        patch.object(gcs, "service_account_credentials", return_value=Held()),
        pytest.raises(RuntimeError, match="download failed") as caught,
        gcs.Bucket("test-bucket", {}).download(OBJ),
    ):
        pytest.fail("delivered an invalid object")
    assert len(urls) == 1
    assert caught.value.__context__ is None


@pytest.mark.parametrize(
    "body",
    [
        b'{"nextPageToken":"loop"}',
        b'{"nextPageToken":null}',
        b'{"items":[{}]}',
        b'{"items":[{"name":"outside","generation":"1","size":"3"}]}',
        b'{"items":',
    ],
)
def test_incomplete_listing(monkeypatch: pytest.MonkeyPatch, body: bytes) -> None:
    urls = serve(monkeypatch, [reply(body), reply(body)])
    with (
        patch.object(gcs, "service_account_credentials", return_value=Held()),
        pytest.raises(RuntimeError, match="GCS"),
    ):
        _ = list(gcs.Bucket("test-bucket", {}).list("test/"))
    assert urls
