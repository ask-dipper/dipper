"""An HTTP reason phrase is text from outside, and may repeat a credential."""

import ast
import json
from base64 import b64decode
from collections.abc import Iterator, Mapping
from io import BytesIO
from pathlib import Path
from typing import cast
from urllib.parse import quote_plus

import pytest
import requests
from google.auth.credentials import Credentials
from google.oauth2 import service_account
from requests.adapters import HTTPAdapter

import analytics_ingestion
from analytics_ingestion.client import client_config
from analytics_ingestion.defs.sources import configured_source
from analytics_ingestion.google_sheets.source import tabs_of
from analytics_ingestion.kit.windowed import WindowedSource, WindowRead
from analytics_ingestion.registry import default_registry
from tests.source_environment import SETTINGS, write_environment
from tests.test_prune import WINDOW

# Shaped as Klaviyo asks, with characters that URL encoding changes.
VALUE = "pk_made+up/for-tests=="
QUOTED = quote_plus(VALUE)
# Nothing of theirs passes through requests: SQL drivers and urllib.
OTHER_TRANSPORTS = {"bigquery", "shopify", "snowflake"}
SECRETS = {
    "access_token",
    "api_key",
    "api_token",
    "auth_token",
    "client_secret",
    "password",
    "refresh_token",
}
CREDENTIAL_HEADERS = {
    "access-token",
    "authorization",
    "x-authorization",
}


class Held(Credentials):
    """A Google credential that already has its token."""

    def __init__(self) -> None:
        super().__init__()
        self.token = VALUE

    def refresh(self, request: object) -> None:
        del request


class Echo:
    """Refuses every request with the credentials it carried in the reason."""

    def __init__(self, status: int = 400) -> None:
        self.status = status
        self.asked: list[str] = []
        self.sent: list[str] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> "Echo":
        def send(
            _: HTTPAdapter, request: requests.PreparedRequest, **__: object
        ) -> requests.Response:
            return self.answer(request)

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def answer(self, request: requests.PreparedRequest) -> requests.Response:
        response = requests.Response()
        response.request = request
        response.url = request.url or ""
        if response.url.endswith("AuthServer/api/Token"):
            response.status_code = 200
            response.raw = BytesIO(json.dumps({"access_token": VALUE}).encode())
            return response
        if response.url.endswith("/api/oauth2/token"):
            response.status_code = 200
            response.raw = BytesIO(
                json.dumps(
                    {
                        "access_token": VALUE,
                        "refresh_token": VALUE,
                        "expires_in": 3600,
                    }
                ).encode()
            )
            return response
        self.asked.append(response.url)
        carried = [
            str(value)
            for name, value in request.headers.items()
            if name.lower() in CREDENTIAL_HEADERS
        ]
        self.sent += [
            b64decode(value.removeprefix("Basic ")).decode()
            if value.startswith("Basic ")
            else value
            for value in carried
        ]
        response.status_code = self.status
        echoed = " ".join([*carried, *map(quote_plus, carried)])
        response.reason = f"Denied {echoed} {VALUE} {QUOTED}"
        response.raw = BytesIO(b"{}")
        return response


def _settings() -> dict[str, dict[str, object]]:
    return {
        file: {
            name: VALUE if name in SECRETS else value for name, value in given.items()
        }
        for file, given in SETTINGS.items()
    }


def _sources(env: Mapping[str, str]) -> Iterator[WindowedSource]:
    config = client_config()
    for name, declaration in default_registry().declarations.items():
        if declaration.connector in OTHER_TRANSPORTS:
            continue
        named = name in config.sources.registry.connection_sources
        listed = cast(Mapping[str, object], config.sources.raw(name)) if named else ()
        for connection in listed or (None,):
            yield configured_source(config, env, declaration, connection)


def _chain(problem: BaseException) -> Iterator[BaseException]:
    pending = [problem]
    seen: set[int] = set()
    while pending:
        error = pending.pop()
        if id(error) in seen:
            continue
        seen.add(id(error))
        yield error
        pending += [e for e in (error.__context__, error.__cause__) if e is not None]


def _repeats(problem: BaseException, echo: Echo) -> bool:
    secrets = {"Denied", VALUE, QUOTED, *echo.sent, *map(quote_plus, echo.sent)}
    texts = [f"{error!s} {error!r}" for error in _chain(problem)]
    return any(secret in text for secret in secrets for text in texts)


def _refusal(source: WindowedSource, env: Mapping[str, str], table: str) -> Exception:
    with pytest.raises(Exception, match=r"\S") as caught:
        found = source.read(env, *WINDOW)
        opened = found.source if isinstance(found, WindowRead) else found
        _ = list(opened.with_resources(table))
    return caught.value


def test_no_connector_repeats_a_credential_from_the_http_reason(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A source that reads over HTTP joins this test by itself."""

    def held(_info: object, **_: object) -> Held:
        return Held()

    monkeypatch.setattr(service_account.Credentials, "from_service_account_info", held)
    env = write_environment(monkeypatch, tmp_path, settings=_settings())
    leaks: list[str] = []
    for source in _sources(env):
        for table in source.tables:
            echo = Echo().install(monkeypatch)
            problem = _refusal(source, env, table.name)
            assert echo.asked, f"{source.name}.{table.name}: {problem}"
            if _repeats(problem, echo):
                leaks.append(f"{source.name}.{table.name}")
    assert leaks == []


@pytest.mark.parametrize("status", [400, 499])
def test_a_default_error_keeps_its_status_url_and_response(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    echo = Echo(status).install(monkeypatch)
    with pytest.raises(requests.HTTPError) as caught:
        _ = tabs_of(VALUE, "fixture")
    assert str(status) in str(caught.value)
    assert "sheets.googleapis.com" in str(caught.value)
    assert caught.value.response is not None
    assert caught.value.response.status_code == status
    assert echo.sent == [f"Bearer {VALUE}"]
    assert not _repeats(caught.value, echo)


def test_every_rest_client_uses_the_shared_session() -> None:
    """dlt opens a client without a session itself, and that one would quote
    the provider's reason phrase."""
    root = Path(analytics_ingestion.__file__).parent
    without: list[str] = []
    for path in sorted(root.rglob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(), filename=str(path))):
            if isinstance(node, ast.Call) and ast.unparse(node.func) == "RESTClient":
                given = {keyword.arg for keyword in node.keywords}
            elif isinstance(node, ast.Dict):
                given = {
                    key.value for key in node.keys if isinstance(key, ast.Constant)
                }
                if "base_url" not in given:
                    continue
            else:
                continue
            if "session" not in given:
                without.append(f"{path.relative_to(root)}:{node.lineno}")
    assert without == []
