"""Read current GCS objects via the JSON API. Never expose a URL or response."""

import re
from base64 import b64encode
from collections.abc import Callable, Generator, Iterator, Mapping
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from functools import cached_property
from tempfile import TemporaryFile
from time import sleep
from typing import BinaryIO, Protocol
from urllib.parse import quote

import google_crc32c
import requests
from google.auth.exceptions import RefreshError, TransportError
from google.auth.transport.requests import Request
from pydantic import BaseModel, Field
from urllib3.exceptions import ProtocolError, ReadTimeoutError, SSLError
from urllib3.response import HTTPResponse

from analytics_ingestion.kit.google import GoogleAuth, service_account_credentials
from analytics_ingestion.kit.http import StandardReasonAdapter

HOST = "storage.googleapis.com"
TOKEN = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/devstorage.read_only"
CHUNK = 256 * 1024


@dataclass(frozen=True)
class Object:
    name: str
    generation: str
    size: int


class _Item(BaseModel):
    name: str = Field(min_length=1)
    generation: str = Field(pattern=r"^[1-9][0-9]*$")
    size: str = Field(pattern=r"^[0-9]+$")


class _Page(BaseModel, extra="forbid"):
    items: list[_Item] = Field(default_factory=list)
    nextPageToken: str | None = Field(default=None, min_length=1)


def _session(host: str) -> requests.Session:
    session = requests.Session()
    session.trust_env = False
    # No adapter for any other host, including redirects during token refresh.
    session.adapters.clear()
    session.mount(f"https://{host}/", StandardReasonAdapter())
    return session


def _auth(info: Mapping[str, object]) -> GoogleAuth:
    # Do not follow a supplied token_uri, universe or impersonation setting.
    key = {
        k: info[k]
        for k in ("client_email", "private_key", "private_key_id")
        if k in info
    }
    key["token_uri"] = TOKEN
    credentials = service_account_credentials(key, SCOPE, "service_account")
    return GoogleAuth(credentials, Request(session=_session("oauth2.googleapis.com")))


class _Refused(Exception):
    def __init__(self, status: int) -> None:
        super().__init__()
        self.status = status


def _retry[T](operation: str, read: Callable[[], T]) -> T:
    # SDK, transport and validation exceptions can all quote private data.
    # Raise only a fixed diagnostic outside the original exception context.
    for delay in (0, 1, 2):
        if delay:
            sleep(delay)
        detail = "invalid credentials or response"
        transient = False
        with suppress(Exception):
            try:
                return read()
            except _Refused as error:
                detail = f"HTTP {error.status}"
                transient = error.status == 429 or 500 <= error.status < 600
            except TransportError:
                detail = "token endpoint connection interrupted"
                transient = True
            except RefreshError as error:
                # Google Auth already retried temporary token endpoint responses.
                if getattr(error, "retryable", False) is True:
                    detail = "token endpoint unavailable"
            except (requests.Timeout, ReadTimeoutError):
                detail = "timeout"
                transient = True
            except (
                requests.ConnectionError,
                requests.exceptions.ChunkedEncodingError,
                ProtocolError,
                SSLError,
            ):
                detail = "connection interrupted"
                transient = True
        if not transient:
            break
    raise RuntimeError(f"GCS {operation} failed: {detail}")


class _Checksum(Protocol):
    def update(self, chunk: bytes, /) -> None: ...
    def digest(self) -> bytes: ...


def _checksum() -> _Checksum:
    # Both google-crc32c implementations leave update's input unannotated.
    return google_crc32c.Checksum()


def _crc32c(header: str) -> str:
    # Requests joins repeated x-goog-hash fields with commas. Require exactly
    # one CRC32C, never substitute MD5 (absent for composite objects).
    checksums: list[str] = []
    for field in header.split(","):
        name, _, value = field.strip(" \t").partition("=")
        if name == "crc32c":
            checksums.append(value)
        elif name != "md5":
            raise ValueError("Invalid hash header")
    if len(checksums) != 1:
        raise ValueError("Missing or ambiguous CRC32C")
    return checksums[0]


def _copy(response: requests.Response, target: BinaryIO, obj: Object) -> None:
    if response.status_code != 200:
        raise _Refused(response.status_code)
    if response.headers.get("x-goog-generation") != obj.generation:
        raise ValueError("Unexpected object version or status")
    # Trust only the pinned generation's HTTPS media response from HOST.
    # CRC32C detects corruption, not forgery. No hash means no download.
    expected = _crc32c(response.headers["x-goog-hash"])
    raw: object = vars(response).get("raw")
    if not isinstance(raw, HTTPResponse):
        raise ValueError("Missing raw stream")
    checksum = _checksum()
    # iter_content would decompress gzip before we could verify stored bytes.
    for chunk in raw.stream(CHUNK, decode_content=False):
        if target.tell() + len(chunk) > obj.size:
            raise ValueError("Long object")
        checksum.update(chunk)
        _ = target.write(chunk)
    if b64encode(checksum.digest()).decode("ascii") != expected:
        raise ValueError("Invalid CRC32C")
    if target.tell() != obj.size:
        raise ValueError("Short object")
    _ = target.seek(0)


class Bucket:
    def __init__(self, bucket: str, service_account: Mapping[str, object]) -> None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{1,220}[a-z0-9]", bucket):
            raise ValueError("Invalid GCS bucket name")
        self._url = f"https://{HOST}/storage/v1/b/{bucket}/o"
        self._info = service_account

    @cached_property
    def _credentials(self) -> GoogleAuth:
        return _auth(self._info)

    def _page(self, params: Mapping[str, str]) -> _Page:
        with (
            _session(HOST) as session,
            session.get(
                self._url,
                params=params,
                auth=self._credentials,
                allow_redirects=False,
                timeout=60,
                stream=True,
            ) as response,
        ):
            if response.status_code != 200:
                raise _Refused(response.status_code)
            body = bytearray()
            for chunk in response.iter_content(CHUNK):
                body.extend(chunk)
                if len(body) > 8 * 1024 * 1024:
                    raise ValueError("Oversize listing")
            page = _Page.model_validate_json(body, strict=True)
            if "nextPageToken" in page.model_fields_set and page.nextPageToken is None:
                raise ValueError("Missing continuation")
            return page

    def list(self, prefix: str) -> Iterator[Object]:
        params = {
            "prefix": prefix,
            "fields": "nextPageToken,items(name,generation,size)",
        }
        seen: set[str] = set()
        previous = ""
        while True:
            page = _retry("object listing", lambda: self._page(params))
            for item in page.items:
                if not item.name.startswith(prefix) or item.name <= previous:
                    raise RuntimeError("Invalid GCS listing order or prefix")
                previous = item.name
                yield Object(item.name, item.generation, int(item.size))
            token = page.nextPageToken
            if token is None:
                return
            if token in seen:
                raise RuntimeError("GCS listing repeated a page token")
            seen.add(token)
            params["pageToken"] = token

    def _fetch(self, obj: Object, target: BinaryIO) -> None:
        _ = target.seek(0)
        _ = target.truncate()
        params = {"alt": "media", "ifGenerationMatch": obj.generation}
        with (
            _session(HOST) as session,
            session.get(
                f"{self._url}/{quote(obj.name, safe='')}",
                params=params,
                auth=self._credentials,
                allow_redirects=False,
                stream=True,
                # Ask GCS not to decompress: cloud.google.com/storage/docs/transcoding
                headers={"Accept-Encoding": "gzip"},
                timeout=60,
            ) as response,
        ):
            _copy(response, target, obj)

    @contextmanager
    def download(self, obj: Object) -> Generator[BinaryIO]:
        """Yield a verified, seekable temporary file; discard it on exit."""
        if obj.name in {"", ".", ".."}:
            raise ValueError("Invalid GCS object name")
        with TemporaryFile() as target:
            _retry("download", lambda: self._fetch(obj, target))
            yield target
