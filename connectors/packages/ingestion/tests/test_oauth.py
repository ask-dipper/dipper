"""Rotating single-use OAuth 2.0 refresh token persistence, locking, fail-closed
encryption and non-retryable terminal errors (ADR 0121)."""

from __future__ import annotations

import json
import os
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs

import dagster as dg
import dlt
import pytest
import requests
from dlt.sources.helpers.requests import Session
from joserfc import jwe
from joserfc.jwk import RSAKey
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.http import (
    StandardReasonAdapter,
    mounted,
    retrying_session,
)
from analytics_ingestion.kit.oauth import (
    TOKEN_HEADER,
    OAuthClient,
    OAuthReauthRequired,
    RotatingOAuth2Auth,
)
from analytics_ingestion.kit.partitioned import stoppable_load
from analytics_ingestion.kit.source_encryption import (
    ALGORITHMS,
    KEY_PATH,
    PUBLIC_KEY,
)
from analytics_ingestion.kit.source_encryption import (
    HEADER as SETTINGS_HEADER,
)
from analytics_ingestion.kit.windowed import Table, WindowedSource, load

TOKEN_URL = "https://auth.example.test/oauth2/token"
DATA_URL = "https://api.example.test/v2/items"


def _env(tmp_path: Path, **extra: str) -> dict[str, str]:
    secrets = tmp_path / "secrets"
    secrets.mkdir(exist_ok=True)
    state = tmp_path / "state"
    state.mkdir(exist_ok=True)
    return {
        "ANALYTICS_ENVIRONMENT": "local",
        "ANALYTICS_SOURCE_SECRETS_ROOT": str(secrets),
        "ANALYTICS_INGESTION_STATE_ROOT": str(state),
        **extra,
    }


def _client(**changes: object) -> OAuthClient:
    base: dict[str, object] = {
        "settings_stem": "patreon",
        "token_url": TOKEN_URL,
        "client_id": "cid-1",
        "client_secret": "csec-1",
        "seed_refresh_token": "seed-rt-1",
        "refresh_buffer_seconds": 300,
    }
    base.update(changes)
    return OAuthClient(
        settings_stem=str(base["settings_stem"]),
        token_url=str(base["token_url"]),
        client_id=str(base["client_id"]),
        client_secret=str(base["client_secret"]),
        seed_refresh_token=str(base["seed_refresh_token"]),
        refresh_buffer_seconds=int(str(base["refresh_buffer_seconds"])),
    )


def _setup_encrypted(tmp_path: Path) -> tuple[dict[str, str], Path, RSAKey]:
    key_dir = tmp_path / "keys"
    key_dir.mkdir(mode=0o700)
    key_file = key_dir / "source.pem"
    key = RSAKey.generate_key(3072)
    fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as handle:
        _ = handle.write(key.as_pem(private=True))
    env = _env(tmp_path, **{KEY_PATH: str(key_file)})
    pub = Path(env["ANALYTICS_SOURCE_SECRETS_ROOT"]) / PUBLIC_KEY
    _ = pub.write_bytes(key.as_pem())
    pub.chmod(0o640)
    return env, key_file, key


class _FakeOAuthServer:
    """Single-use rotating refresh token server + data endpoint."""

    def __init__(self, initial_refresh: str = "seed-rt-1") -> None:
        self.valid_refresh = initial_refresh
        self.valid_access = ""
        self.refresh_calls: list[dict[str, str]] = []
        self.data_calls: list[tuple[str, dict[str, object]]] = []
        self.force_401_count = 0
        self.next_refresh_status = 200
        self.next_refresh_body: bytes | None = None
        self.counter = 0

    def install(self, monkeypatch: pytest.MonkeyPatch) -> _FakeOAuthServer:
        def send(
            adapter: HTTPAdapter, request: requests.PreparedRequest, **kwargs: object
        ) -> requests.Response:
            response = requests.Response()
            response.request = request
            response.url = request.url or ""
            response.connection = adapter
            if request.url == TOKEN_URL:
                return self._handle_token(request, response)
            return self._handle_data(request, response, dict(kwargs))

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def _handle_token(
        self, request: requests.PreparedRequest, response: requests.Response
    ) -> requests.Response:
        form = {k: v[0] for k, v in parse_qs(str(request.body)).items()}
        self.refresh_calls.append(form)
        if self.next_refresh_body is not None:
            response.status_code = self.next_refresh_status
            response.raw = BytesIO(self.next_refresh_body)
            return response
        if self.next_refresh_status != 200:
            response.status_code = self.next_refresh_status
            response.raw = BytesIO(b'{"error": "invalid_grant"}')
            return response
        if form.get("refresh_token") != self.valid_refresh:
            response.status_code = 400
            response.raw = BytesIO(b'{"error": "invalid_grant"}')
            return response
        self.counter += 1
        self.valid_access = f"at-{self.counter}"
        self.valid_refresh = f"rt-{self.counter}"
        body = {
            "access_token": self.valid_access,
            "refresh_token": self.valid_refresh,
            "expires_in": 3600,
            "token_type": "Bearer",
        }
        response.status_code = 200
        response.raw = BytesIO(json.dumps(body).encode())
        return response

    def _handle_data(
        self,
        request: requests.PreparedRequest,
        response: requests.Response,
        kwargs: dict[str, object],
    ) -> requests.Response:
        auth = str(request.headers.get("Authorization", ""))
        self.data_calls.append((auth, kwargs))
        if self.force_401_count > 0:
            self.force_401_count -= 1
            response.status_code = 401
            response.raw = BytesIO(b'{"error": "expired"}')
            return response
        response.status_code = 200 if auth == f"Bearer {self.valid_access}" else 401
        response.raw = BytesIO(b'{"ok": true}')
        return response


def test_repr_hides_secrets_and_validates_stem() -> None:
    client = _client()
    text = repr(client)
    assert "csec-1" not in text
    assert "seed-rt-1" not in text
    with pytest.raises(ValueError, match="settings_stem"):
        _ = _client(settings_stem="../bad")


def test_standalone_refresh_cache_rotation_and_seed_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = _env(tmp_path)
    server = _FakeOAuthServer().install(monkeypatch)
    now = [1000.0]
    session = mounted(
        Session(raise_for_status=False), StandardReasonAdapter(max_retries=0)
    )

    auth = RotatingOAuth2Auth(env, _client(), clock=lambda: now[0])
    assert session.get(DATA_URL, auth=auth).status_code == 200
    assert len(server.refresh_calls) == 1
    token_file = (
        Path(env["ANALYTICS_INGESTION_STATE_ROOT"])
        / "_oauth"
        / "patreon"
        / "local"
        / "oauth_token.json"
    )
    assert token_file.stat().st_mode & 0o777 == 0o600

    # Cached token reused; rotating client_secret preserves live refresh token.
    now[0] = 2000.0
    assert session.get(DATA_URL, auth=auth).status_code == 200
    assert len(server.refresh_calls) == 1
    now[0] = 4400.0
    auth_new_secret = RotatingOAuth2Auth(
        env, _client(client_secret="csec-2"), clock=lambda: now[0]
    )
    assert session.get(DATA_URL, auth=auth_new_secret).status_code == 200
    assert server.refresh_calls[1]["refresh_token"] == "rt-1"

    # New seed refresh token or client_id discards stale rotated state.
    server.valid_refresh = "seed-rt-reauth"
    auth_reauth = RotatingOAuth2Auth(
        env, _client(seed_refresh_token="seed-rt-reauth"), clock=lambda: now[0]
    )
    assert session.get(DATA_URL, auth=auth_reauth).status_code == 200
    assert server.refresh_calls[2]["refresh_token"] == "seed-rt-reauth"


def test_encrypted_mode_roundtrip_domain_separation_and_fail_closed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env, key_file, key = _setup_encrypted(tmp_path)
    _ = _FakeOAuthServer().install(monkeypatch)
    session = mounted(
        Session(raise_for_status=False), StandardReasonAdapter(max_retries=0)
    )

    auth = RotatingOAuth2Auth(env, _client(), clock=lambda: 1000.0)
    assert session.get(DATA_URL, auth=auth).status_code == 200
    oauth_dir = (
        Path(env["ANALYTICS_INGESTION_STATE_ROOT"]) / "_oauth" / "patreon" / "local"
    )
    jwe_file = oauth_dir / "oauth_token.jwe"
    assert jwe_file.stat().st_mode & 0o777 == 0o600
    wrapper = cast(dict[str, str], json.loads(jwe_file.read_text()))
    message = jwe.decrypt_compact(wrapper["$jwe"], key, algorithms=ALGORITHMS)
    assert message.protected == TOKEN_HEADER

    # Second instance decrypts and reuses cached token.
    auth2 = RotatingOAuth2Auth(env, _client(), clock=lambda: 1200.0)
    assert session.get(DATA_URL, auth=auth2).status_code == 200

    # Fail closed on missing key, plaintext file, key in state, or wrong JWE typ.
    no_key_env = {k: v for k, v in env.items() if k != KEY_PATH}
    with pytest.raises(ValueError, match=KEY_PATH):
        _ = session.get(
            DATA_URL,
            auth=RotatingOAuth2Auth(no_key_env, _client(), clock=lambda: 1200.0),
        )
    json_file = oauth_dir / "oauth_token.json"
    _ = json_file.write_text("{}")
    json_file.chmod(0o600)
    with pytest.raises(ValueError, match="plaintext"):
        _ = session.get(DATA_URL, auth=auth2)
    json_file.unlink()

    bad_key = Path(env["ANALYTICS_INGESTION_STATE_ROOT"]) / "bad.pem"
    _ = bad_key.write_bytes(key_file.read_bytes())
    bad_key.chmod(0o600)
    with pytest.raises(ValueError, match="outside"):
        _ = session.get(
            DATA_URL,
            auth=RotatingOAuth2Auth(
                {**env, KEY_PATH: str(bad_key)}, _client(), clock=lambda: 1200.0
            ),
        )

    # Cross-protocol JWE (source-settings-v1+jwe) is rejected.
    public = RSAKey.import_key(key.as_pem())
    wrong_typ = jwe.encrypt_compact(
        SETTINGS_HEADER, message.plaintext or b"{}", public, algorithms=ALGORITHMS
    )
    _ = jwe_file.write_text(json.dumps({"$jwe": wrong_typ}))
    with pytest.raises(ValueError, match="authenticate"):
        _ = session.get(DATA_URL, auth=auth2)


def test_lock_and_token_reject_symlinks_and_loose_modes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = _env(tmp_path)
    _ = _FakeOAuthServer().install(monkeypatch)
    session = mounted(
        Session(raise_for_status=False), StandardReasonAdapter(max_retries=0)
    )
    oauth_dir = (
        Path(env["ANALYTICS_INGESTION_STATE_ROOT"]) / "_oauth" / "patreon" / "local"
    )
    oauth_dir.mkdir(parents=True, mode=0o700)
    target = tmp_path / "elsewhere"
    _ = target.write_text("")
    lock = oauth_dir / "oauth_token.lock"
    lock.symlink_to(target)
    with pytest.raises(ValueError, match="symlink"):
        _ = session.get(
            DATA_URL, auth=RotatingOAuth2Auth(env, _client(), clock=lambda: 1000.0)
        )
    lock.unlink()
    _ = lock.write_text("")
    lock.chmod(0o644)
    with pytest.raises(ValueError, match="0600"):
        _ = session.get(
            DATA_URL, auth=RotatingOAuth2Auth(env, _client(), clock=lambda: 1000.0)
        )


def test_concurrent_threads_and_401_retry_preserve_kwargs_and_cap_retries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = _env(tmp_path)
    server = _FakeOAuthServer().install(monkeypatch)
    auth = RotatingOAuth2Auth(env, _client(), clock=lambda: 1000.0)

    def fetch(_: int) -> int:
        return retrying_session().get(DATA_URL, auth=auth, timeout=17).status_code

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert list(pool.map(fetch, range(6))) == [200] * 6
    assert len(server.refresh_calls) == 1

    # 401 refreshes once and preserves timeout on the retried send().
    server.force_401_count = 1
    assert retrying_session().get(DATA_URL, auth=auth, timeout=17).status_code == 200
    assert len(server.refresh_calls) == 2
    assert server.data_calls[-1][1].get("timeout") == 17

    # Two consecutive 401s cap at one refresh (no infinite loop).
    server.force_401_count = 2
    assert retrying_session().get(DATA_URL, auth=auth, timeout=17).status_code == 401
    assert len(server.refresh_calls) == 3


def test_terminal_errors_5xx_nonfinite_expiry_and_dagster_no_retry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = _env(tmp_path)
    server = _FakeOAuthServer().install(monkeypatch)
    session = mounted(
        Session(raise_for_status=False), StandardReasonAdapter(max_retries=0)
    )

    # 5xx on refresh POST is never retried and raises RuntimeError.
    server.next_refresh_status = 502
    with pytest.raises(RuntimeError, match="HTTP 502"):
        _ = session.get(
            DATA_URL, auth=RotatingOAuth2Auth(env, _client(), clock=lambda: 1000.0)
        )
    assert len(server.refresh_calls) == 1

    # Non-finite expires_in (1e309) is rejected before persisting.
    server.next_refresh_status = 200
    server.next_refresh_body = (
        b'{"access_token":"a","refresh_token":"r","expires_in":1e309}'
    )
    with pytest.raises(RuntimeError, match="required fields"):
        _ = session.get(
            DATA_URL, auth=RotatingOAuth2Auth(env, _client(), clock=lambda: 1000.0)
        )

    # 400 invalid_grant is terminal, unwrapped in load(), allow_retries=False.
    server.next_refresh_status = 400
    server.next_refresh_body = b'{"error": "invalid_grant"}'

    def broken_read(
        read_env: Mapping[str, str], _start: datetime, _end: datetime
    ) -> dlt.sources.DltSource:
        @dlt.resource(name="items")
        def items() -> object:
            _ = session.get(
                DATA_URL,
                auth=RotatingOAuth2Auth(read_env, _client(), clock=lambda: 1000.0),
            )
            yield {"id": "1"}

        @dlt.source(name="patreon_test")
        def make_source() -> list[object]:
            return [items]

        return make_source()

    source = WindowedSource(
        "patreon_test",
        (Table("items", ("id",), None, "Test items."),),
        broken_read,
    )
    window = (datetime(2026, 12, 5, tzinfo=UTC), datetime(2026, 12, 6, tzinfo=UTC))
    with pytest.raises(OAuthReauthRequired, match="invalid_grant") as caught:
        _ = load(source, env, window)
    assert "seed-rt-1" not in str(caught.value)

    for key, value in env.items():
        monkeypatch.setenv(key, value)
    with pytest.raises(dg.Failure) as failure:
        _ = stoppable_load(source, window, ["items"])
    assert failure.value.allow_retries is False
