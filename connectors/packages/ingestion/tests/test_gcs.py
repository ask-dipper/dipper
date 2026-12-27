"""GCS pagination, generation preconditions and complete binary downloads."""

import gzip
from base64 import b64encode
from collections.abc import Iterator
from io import BytesIO
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import google_crc32c
import pytest
import requests
from google.auth.exceptions import RefreshError, TransportError
from requests.adapters import HTTPAdapter
from urllib3.connectionpool import HTTPConnectionPool
from urllib3.exceptions import ProtocolError, ReadTimeoutError, SSLError
from urllib3.response import HTTPResponse

from analytics_ingestion.kit import gcs
from tests.test_http_reasons import Held

OBJ = gcs.Object("test/private?#", "123", 4)


def reply(body: bytes, status: int = 200, generation: str = "123") -> requests.Response:
    response = requests.Response()
    response.status_code = status
    response.headers["x-goog-generation"] = generation
    response.headers["x-goog-hash"] = "crc32c=rth90Q=="  # b"data"
    response.raw = HTTPResponse(body=BytesIO(body), preload_content=False)
    return response


def serve(monkeypatch: pytest.MonkeyPatch, pages: list[requests.Response]) -> list[str]:
    urls: list[str] = []

    def send(
        _: HTTPAdapter, request: requests.PreparedRequest, **kwargs: object
    ) -> requests.Response:
        assert kwargs["stream"]
        assert request.method == "GET"
        assert str(request.headers["Authorization"]).startswith("Bearer ")
        if "alt=media" in str(request.url):
            assert request.headers["Accept-Encoding"] == "gzip"
        urls.append(request.url or "")
        return pages.pop(0)

    monkeypatch.setattr(HTTPAdapter, "send", send)
    return urls


def test_token_transport_recovers(monkeypatch: pytest.MonkeyPatch) -> None:
    urls = serve(monkeypatch, [reply(b"{}")])
    credentials = Held()

    def refresh(_: object) -> None:
        if not attempts:
            attempts.append(1)
            raise TransportError("private")
        credentials.token = "fresh"

    attempts: list[int] = []
    with (
        patch.object(credentials, "token", None),
        patch.object(gcs, "sleep"),
        patch.object(gcs, "service_account_credentials", return_value=credentials),
        patch.object(credentials, "refresh", side_effect=refresh) as renewed,
    ):
        assert list(gcs.Bucket("test-bucket", {}).list("test/")) == []
    assert renewed.call_count == 2
    assert len(urls) == 1


@pytest.mark.parametrize(
    ("failure", "attempts", "message"),
    [
        (TransportError("private"), 3, "token endpoint connection interrupted"),
        (RefreshError("private", retryable=True), 1, "token endpoint unavailable"),
        (RefreshError("private"), 1, "invalid credentials"),
    ],
)
def test_token_failure_is_bounded_and_safe(
    failure: Exception, attempts: int, message: str
) -> None:
    credentials = Held()
    with (
        patch.object(credentials, "token", None),
        patch.object(gcs, "sleep"),
        patch.object(gcs, "service_account_credentials", return_value=credentials),
        patch.object(credentials, "refresh", side_effect=failure) as renewed,
        pytest.raises(RuntimeError, match=message) as caught,
    ):
        _ = list(gcs.Bucket("test-bucket", {}).list("test/"))
    assert renewed.call_count == attempts
    assert caught.value.__context__ is None
    assert "private" not in str(caught.value)


@pytest.mark.parametrize(
    "failure",
    [
        ProtocolError("private"),
        ReadTimeoutError(HTTPConnectionPool("test.invalid"), "/", "private"),
        SSLError("private"),
    ],
)
def test_retry_page_and_interrupted_download(
    monkeypatch: pytest.MonkeyPatch, failure: Exception
) -> None:
    broken = reply(b"")
    raw = HTTPResponse(body=BytesIO(), preload_content=False)
    broken.raw = raw
    with (
        patch.object(gcs, "sleep"),
        patch.object(raw, "stream", return_value=interrupted(failure)),
    ):
        urls = serve(
            monkeypatch, [reply(b"busy", 503), reply(b"{}"), broken, reply(b"data")]
        )
        with patch.object(gcs, "service_account_credentials", return_value=Held()):
            bucket = gcs.Bucket("test-bucket", {})
            assert list(bucket.list("test/")) == []
            with bucket.download(OBJ) as file:
                assert file.read() == b"data"
    assert len(urls) == 4
    assert urls[0] == urls[1]
    assert urls[2] == urls[3]


def interrupted(failure: Exception) -> Iterator[bytes]:
    yield b"xx"
    raise failure


def test_retry_limit_hides_body(monkeypatch: pytest.MonkeyPatch) -> None:
    urls = serve(monkeypatch, [reply(b"private", 429) for _ in range(4)])
    with (
        patch.object(gcs, "sleep"),
        patch.object(gcs, "service_account_credentials", return_value=Held()),
        pytest.raises(RuntimeError, match="HTTP 429") as caught,
    ):
        _ = list(gcs.Bucket("test-bucket", {}).list("test/"))
    assert len(urls) == 3
    assert caught.value.__context__ is None
    assert "private" not in str(caught.value)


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


def test_verify_stored_gzip_in_chunks(monkeypatch: pytest.MonkeyPatch) -> None:
    body = gzip.compress(b"data", mtime=0)
    crc = b64encode(google_crc32c.Checksum(body).digest()).decode("ascii")
    response = reply(body)
    response.raw = HTTPResponse(
        body=BytesIO(body), headers={"Content-Encoding": "gzip"}, preload_content=False
    )
    response.headers["Content-Encoding"] = "gzip"
    response.headers["x-goog-hash"] = f"md5=AAAAAAAAAAAAAAAAAAAAAA==, crc32c={crc}"
    _ = serve(monkeypatch, [response])
    monkeypatch.setattr(gcs, "CHUNK", 3)
    with (
        patch.object(gcs, "service_account_credentials", return_value=Held()),
        gcs.Bucket("test-bucket", {}).download(
            gcs.Object(OBJ.name, OBJ.generation, len(body))
        ) as file,
    ):
        assert file.read() == body


@pytest.mark.parametrize(
    "header",
    [
        None,
        "md5=jXd/OF09/siBXSD3SWAm3A==",
        "crc32c=private",
        "crc32c=rth90R==",  # Noncanonical padding bits.
        "crc32c=AAAAAA==,crc32c=rth90Q==",
        "crc32c=rth90Q==, crc32c=AAAAAA==",
    ],
)
def test_require_one_valid_crc(
    monkeypatch: pytest.MonkeyPatch, header: str | None
) -> None:
    response = reply(b"data")
    if header is None:
        del response.headers["x-goog-hash"]
    else:
        response.headers["x-goog-hash"] = header
    _ = serve(monkeypatch, [response])
    with (
        patch.object(gcs, "service_account_credentials", return_value=Held()),
        pytest.raises(RuntimeError) as caught,
        gcs.Bucket("test-bucket", {}).download(OBJ),
    ):
        pytest.fail("released unverified bytes")
    assert str(caught.value) == "GCS download failed: invalid credentials or response"
    assert caught.value.__context__ is None


@pytest.mark.parametrize(
    "response",
    [
        reply(b"data", 404),
        reply(b"data", 412),
        reply(b"data", 206),
        reply(b"data", generation="999"),
        reply(b"dAta"),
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
