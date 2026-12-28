"""Rotating single-use OAuth 2.0 refresh token storage and auth (ADR 0121).

Standard library connectors whose upstream APIs rotate refresh tokens keep
the seed credential in ``ANALYTICS_SOURCE_SECRETS_ROOT`` (read-only) and
persist live rotated tokens under
``<ANALYTICS_INGESTION_STATE_ROOT>/_oauth/<settings_stem>/<environment>/``.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import math
import os
import threading
import time
import uuid
from collections.abc import Callable, Generator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from stat import S_ISREG
from typing import TYPE_CHECKING, cast, override

import requests
from analytics_client_config import RUNTIME_ENVIRONMENTS
from dlt.sources.helpers.requests import Session
from dlt.sources.helpers.rest_client.auth import AuthConfigBase
from joserfc import jwe
from joserfc.errors import JoseError
from joserfc.jwk import RSAKey
from pydantic import BaseModel, ConfigDict, Field
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.http import StandardReasonAdapter, mounted
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.runtime import NAME, settings_path, state_root
from analytics_ingestion.kit.source_encryption import (
    ALGORITHMS,
    KEY_PATH,
    MAX_PAYLOAD,
    PUBLIC_KEY,
    check_marker,
    private_key,
)

if TYPE_CHECKING:
    from requests._types import CertType, TimeoutType, VerifyType

TOKEN_HEADER = {
    "typ": "oauth-token-v1+jwe",
    "alg": "RSA-OAEP-256",
    "enc": "A256GCM",
}
DEFAULT_BUFFER_SECONDS = 300
REFRESH_TIMEOUT_SECONDS = 30
# Compact JWE with 48 KiB plaintext stays well below 64 KiB on disk.
MAX_TOKEN_FILE_BYTES = 64 * 1024
ALLOWED_OAUTH_ERRORS = frozenset(
    {"invalid_grant", "invalid_client", "unauthorized_client"}
)

_LOCKS_GUARD = threading.Lock()
_LOCKS: dict[Path, threading.Lock] = {}


class OAuthReauthRequired(RuntimeError):
    """The provider rejected the refresh token; a person must re-authorize."""


def from_failure(error: BaseException) -> OAuthReauthRequired | None:
    """Find ``OAuthReauthRequired`` inside dlt's wrapped extraction errors."""
    cause: BaseException | None = error
    seen: set[int] = set()
    while cause is not None and id(cause) not in seen:
        if isinstance(cause, OAuthReauthRequired):
            return cause
        seen.add(id(cause))
        cause = cause.__cause__ or cause.__context__
    return None


@dataclass(frozen=True)
class OAuthClient:
    """Static seed configuration for a rotating-OAuth connector."""

    settings_stem: str
    token_url: str
    client_id: str
    client_secret: str = field(repr=False)
    seed_refresh_token: str = field(repr=False)
    refresh_buffer_seconds: int = DEFAULT_BUFFER_SECONDS

    def __post_init__(self) -> None:
        if not NAME.fullmatch(self.settings_stem):
            raise ValueError(
                f"OAuth settings_stem must match {NAME.pattern}: {self.settings_stem!r}"
            )

    @property
    def seed_sha256(self) -> str:
        """Digest of ``(client_id, seed_refresh_token)``; excludes
        ``client_secret`` so rotating a client secret preserves live tokens."""
        canonical = json.dumps(
            [self.client_id, self.seed_refresh_token],
            separators=(",", ":"),
        ).encode()
        return hashlib.sha256(canonical).hexdigest()


class _TokenState(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)
    settings_stem: str
    environment: str
    seed_sha256: str
    access_token: str = Field(min_length=1, repr=False)
    refresh_token: str = Field(min_length=1, repr=False)
    expires_at: float = Field(allow_inf_nan=False)


def _thread_lock(path: Path) -> threading.Lock:
    if path.is_symlink():
        raise ValueError(f"{path.name}: lock file must not be a symlink")
    key = path.resolve()
    with _LOCKS_GUARD:
        lock = _LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _LOCKS[key] = lock
        return lock


def _mkdir_private(base: Path, parts: tuple[str, ...]) -> Path:
    current = base
    current.mkdir(parents=True, exist_ok=True, mode=0o700)
    for part in parts:
        current = current / part
        current.mkdir(exist_ok=True, mode=0o700)
    return current


def _fsync_dir(folder: Path) -> None:
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _atomic_write(path: Path, data: bytes) -> None:
    """Write ``data`` to a fresh 0o600 temp file, fsync, replace, fsync dir."""
    tmp = path.parent / f".{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as handle:
            _ = handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
        _fsync_dir(path.parent)
    except BaseException:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
        raise


def _check_regular_private(path: Path, stem: str) -> bytes:
    """Open without following symlinks and verify regular file, 0o600, size."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        ) from None
    try:
        info = os.fstat(fd)
        if (
            not S_ISREG(info.st_mode)
            or info.st_nlink != 1
            or info.st_mode & 0o777 != 0o600
            or info.st_size > MAX_TOKEN_FILE_BYTES
        ):
            raise ValueError
        with os.fdopen(fd, "rb") as handle:
            fd = -1
            return handle.read()
    except (OSError, ValueError):
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        ) from None
    finally:
        if fd >= 0:
            os.close(fd)


def _open_lock(path: Path, stem: str) -> int:
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    except OSError:
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        ) from None
    info = os.fstat(fd)
    if not S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o777 != 0o600:
        os.close(fd)
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        )
    return fd


def _environment(env: Mapping[str, str]) -> str:
    value = env.get("ANALYTICS_ENVIRONMENT", "")
    if value not in RUNTIME_ENVIRONMENTS:
        raise ValueError(
            "ANALYTICS_ENVIRONMENT must be local, development or production; "
            "ci uses fixtures"
        )
    return value


class _TokenStore:
    """Fail-closed encrypted or standalone OAuth token persistence."""

    def __init__(self, env: Mapping[str, str], stem: str) -> None:
        self.stem = stem
        self.environment = _environment(env)
        self.state_base = state_root(env)
        self.secrets_dir = settings_path(env, stem).parent
        self.key_env = env.get(KEY_PATH, "").strip()
        self.folder = self.state_base / "_oauth" / stem / self.environment
        self.jwe_path = self.folder / "oauth_token.jwe"
        self.json_path = self.folder / "oauth_token.json"
        self.lock_path = self.folder / "oauth_token.lock"

    @contextmanager
    def locked(self) -> Generator[None]:
        _ = _mkdir_private(self.state_base, ("_oauth", self.stem, self.environment))
        with _thread_lock(self.lock_path):
            fd = _open_lock(self.lock_path, self.stem)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX)
                yield
            finally:
                fcntl.flock(fd, fcntl.LOCK_UN)
                os.close(fd)

    def _encryption_key(self) -> RSAKey | None:
        pub = self.secrets_dir / PUBLIC_KEY
        encrypted = (
            bool(self.key_env)
            or pub.exists()
            or pub.is_symlink()
            or self.jwe_path.exists()
            or self.jwe_path.is_symlink()
        )
        if not encrypted:
            return None
        if not self.key_env:
            raise ValueError(f"{self.stem}: encrypted OAuth state requires {KEY_PATH}")
        if self.json_path.exists() or self.json_path.is_symlink():
            raise ValueError(
                f"{self.stem}: plaintext oauth_token.json is forbidden in "
                "encrypted mode"
            )
        key_file = Path(self.key_env)
        try:
            outside = not key_file.resolve().is_relative_to(self.state_base.resolve())
        except (OSError, RuntimeError):
            raise ValueError(f"{KEY_PATH} must point to a valid private key") from None
        if not outside:
            raise ValueError(
                f"{KEY_PATH} must point outside {self.state_base} as well as "
                "the settings directory"
            )
        key = private_key(key_file, self.secrets_dir)
        check_marker(pub, key)
        return key

    def read(self) -> _TokenState | None:
        key = self._encryption_key()
        target = self.jwe_path if key is not None else self.json_path
        if not target.exists() and not target.is_symlink():
            return None
        raw = _check_regular_private(target, self.stem)
        if key is None:
            return self._validate(raw)
        return self._unseal(raw, key)

    def write(self, state: _TokenState) -> None:
        key = self._encryption_key()
        payload = state.model_dump_json().encode()
        if len(payload) > MAX_PAYLOAD:
            raise ValueError(f"{self.stem}: OAuth token payload exceeds 48 KiB")
        if key is None:
            _atomic_write(self.json_path, payload)
            return
        public = RSAKey.import_key(key.as_pem())
        compact = jwe.encrypt_compact(
            TOKEN_HEADER, payload, public, algorithms=ALGORITHMS
        )
        _atomic_write(self.jwe_path, json.dumps({"$jwe": compact}).encode())

    def _unseal(self, raw: bytes, key: RSAKey) -> _TokenState:
        try:
            wrapper = json_object(cast(object, json.loads(raw)))
            compact = wrapper.get("$jwe") if wrapper is not None else None
            if wrapper is None or len(wrapper) != 1 or not isinstance(compact, str):
                raise ValueError
            message = jwe.decrypt_compact(compact, key, algorithms=ALGORITHMS)
            if (
                message.protected != TOKEN_HEADER
                or message.plaintext is None
                or len(message.plaintext) > MAX_PAYLOAD
            ):
                raise ValueError
            return self._validate(message.plaintext)
        except (JoseError, ValueError, TypeError, KeyError):
            raise ValueError(
                f"{self.stem}: cannot authenticate encrypted OAuth token state"
            ) from None

    def _validate(self, raw: bytes) -> _TokenState:
        try:
            state = _TokenState.model_validate_json(raw)
            if (
                state.settings_stem != self.stem
                or state.environment != self.environment
            ):
                raise ValueError
            return state
        except ValueError:
            raise ValueError(
                f"{self.stem}: invalid persisted OAuth token state"
            ) from None


def _refresh_session() -> Session:
    """Zero-retry session with standard reason phrases for single-use refresh."""
    return mounted(
        Session(raise_for_status=False), StandardReasonAdapter(max_retries=0)
    )


def _known_error_code(response: requests.Response) -> str | None:
    try:
        body = json_object(cast(object, response.json()))
    except ValueError:
        return None
    code = body.get("error") if body is not None else None
    return code if isinstance(code, str) and code in ALLOWED_OAUTH_ERRORS else None


def _exchange(
    client: OAuthClient, refresh_token: str, now: float
) -> tuple[str, str, float]:
    """Exchange ``refresh_token`` once; never retry a timed-out or 5xx POST."""
    session = _refresh_session()
    try:
        response = session.post(
            client.token_url,
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
                "client_id": client.client_id,
                "client_secret": client.client_secret,
            },
            headers={"Accept": "application/json"},
            timeout=REFRESH_TIMEOUT_SECONDS,
            allow_redirects=False,
        )
    except requests.RequestException:
        raise RuntimeError(
            f"{client.settings_stem}: OAuth token refresh transport error"
        ) from None
    finally:
        session.close()
    if response.status_code in (400, 401, 403):
        code = _known_error_code(response)
        detail = f" ({code})" if code else ""
        raise OAuthReauthRequired(
            f"{client.settings_stem}: OAuth refresh rejected "
            f"(HTTP {response.status_code}{detail}); re-authorize or check "
            "credentials"
        )
    if not response.ok:
        raise RuntimeError(
            f"{client.settings_stem}: OAuth token refresh failed "
            f"(HTTP {response.status_code})"
        )
    return _parse_token_reply(client, refresh_token, response, now)


def _parse_token_reply(
    client: OAuthClient,
    current_refresh: str,
    response: requests.Response,
    now: float,
) -> tuple[str, str, float]:
    try:
        body = json_object(cast(object, response.json()))
    except ValueError:
        body = None
    if body is None:
        raise RuntimeError(
            f"{client.settings_stem}: OAuth token endpoint returned non-JSON"
        )
    if body.get("error") in ALLOWED_OAUTH_ERRORS:
        raise OAuthReauthRequired(
            f"{client.settings_stem}: OAuth refresh rejected "
            f"({body['error']}); re-authorize or check credentials"
        )
    access = body.get("access_token")
    expires_in = body.get("expires_in")
    rotated = body.get("refresh_token", current_refresh)
    if (
        not isinstance(access, str)
        or not access
        or not isinstance(rotated, str)
        or not rotated
        or isinstance(expires_in, bool)
        or not isinstance(expires_in, (int, float))
        or not math.isfinite(expires_in)
        or expires_in <= 0
    ):
        raise RuntimeError(
            f"{client.settings_stem}: OAuth token reply missed required fields"
        )
    return access, rotated, now + float(expires_in)


def _send_with_kwargs(
    connection: HTTPAdapter,
    request: requests.PreparedRequest,
    kwargs: Mapping[str, object],
) -> requests.Response:
    """Forward requests' transport kwargs to ``connection.send``."""
    return connection.send(
        request,
        stream=bool(kwargs.get("stream", False)),
        timeout=cast("TimeoutType", kwargs.get("timeout")),
        verify=cast("VerifyType", kwargs.get("verify", True)),
        cert=cast("CertType", kwargs.get("cert")),
        proxies=cast(dict[str, str] | None, kwargs.get("proxies")),
    )


class RotatingOAuth2Auth(AuthConfigBase):
    """dlt REST auth adapter implementing ADR 0121 rotating OAuth tokens."""

    def __init__(
        self,
        env: Mapping[str, str],
        client: OAuthClient,
        *,
        clock: Callable[[], float] = time.time,
    ) -> None:
        super().__init__()
        self._client = client
        self._store = _TokenStore(env, client.settings_stem)
        self._clock = clock

    def _current_token(self, *, failed_token: str | None = None) -> str:
        with self._store.locked():
            now = self._clock()
            state = self._store.read()
            seed = self._client.seed_sha256
            if state is not None and state.seed_sha256 != seed:
                state = None
            if (
                state is not None
                and state.access_token != failed_token
                and state.expires_at - self._client.refresh_buffer_seconds > now
            ):
                return state.access_token
            refresh_with = (
                state.refresh_token
                if state is not None
                else self._client.seed_refresh_token
            )
            access, rotated, expires_at = _exchange(self._client, refresh_with, now)
            updated = _TokenState(
                settings_stem=self._store.stem,
                environment=self._store.environment,
                seed_sha256=seed,
                access_token=access,
                refresh_token=rotated,
                expires_at=expires_at,
            )
            self._store.write(updated)
            return access

    @override
    def __call__(self, request: requests.PreparedRequest) -> requests.PreparedRequest:
        token = self._current_token()
        request.headers["Authorization"] = f"Bearer {token}"
        retried_once = False

        def on_response(
            response: requests.Response, *args: object, **kwargs: object
        ) -> requests.Response:
            nonlocal retried_once
            del args
            if response.status_code != 401 or retried_once:
                return response
            connection = getattr(response, "connection", None)
            if not isinstance(connection, HTTPAdapter):
                return response
            retried_once = True
            fresh = self._current_token(failed_token=token)
            _ = response.content
            response.close()
            # Keep the original prepared request updated for tenacity retries.
            response.request.headers["Authorization"] = f"Bearer {fresh}"
            response.request.deregister_hook("response", on_response)
            retried = response.request.copy()
            sent = _send_with_kwargs(connection, retried, kwargs)
            sent.request = retried
            sent.history.append(response)
            return sent

        request.register_hook("response", on_response)
        return request
