"""Read current GCS objects via the JSON API. Never expose a URL or response."""

import re
from collections.abc import Generator, Iterator, Mapping
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from functools import cached_property
from tempfile import TemporaryFile
from typing import BinaryIO
from urllib.parse import quote

import requests
from google.auth.transport.requests import Request
from pydantic import BaseModel, Field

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


def _copy(response: requests.Response, target: BinaryIO, obj: Object) -> None:
    if (
        response.status_code != 200
        or response.headers.get("x-goog-generation") != obj.generation
    ):
        raise ValueError("Unexpected object version or status")
    if response.headers.get("Content-Encoding", "identity") != "identity":
        raise ValueError("Encoded object")
    for chunk in response.iter_content(CHUNK):
        if target.tell() + len(chunk) > obj.size:
            raise ValueError("Long object")
        _ = target.write(chunk)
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
        # SDK, transport and validation exceptions can all quote private data.
        # Raise outside their context, including for a malformed credential.
        with (
            suppress(Exception),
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
            if response.status_code == 200:
                body = bytearray()
                for chunk in response.iter_content(CHUNK):
                    body.extend(chunk)
                    if len(body) > 8 * 1024 * 1024:
                        raise ValueError("Oversize listing")
                page = _Page.model_validate_json(body, strict=True)
                if (
                    "nextPageToken" in page.model_fields_set
                    and page.nextPageToken is None
                ):
                    raise ValueError("Missing continuation")
                return page
        raise RuntimeError("GCS object listing failed; check the key and list access")

    def list(self, prefix: str) -> Iterator[Object]:
        params = {
            "prefix": prefix,
            "fields": "nextPageToken,items(name,generation,size)",
        }
        seen: set[str] = set()
        previous = ""
        while True:
            page = self._page(params)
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
        params = {"alt": "media", "ifGenerationMatch": obj.generation}
        with (
            suppress(Exception),
            _session(HOST) as session,
            session.get(
                f"{self._url}/{quote(obj.name, safe='')}",
                params=params,
                auth=self._credentials,
                allow_redirects=False,
                stream=True,
                headers={"Accept-Encoding": "identity"},
                timeout=60,
            ) as response,
        ):
            _copy(response, target, obj)
            return
        raise RuntimeError("GCS download failed; object missing, changed or incomplete")

    @contextmanager
    def download(self, obj: Object) -> Generator[BinaryIO]:
        """Yield a verified, seekable temporary file; discard it on exit."""
        if obj.name in {"", ".", ".."}:
            raise ValueError("Invalid GCS object name")
        with TemporaryFile() as target:
            self._fetch(obj, target)
            yield target
