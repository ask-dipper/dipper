"""The HTTP session every REST connector reads with.

A default ``requests`` or dlt status error quotes the response's reason
phrase, which is text from outside: a provider or a proxy could repeat the
request's credentials there. ``retrying_session`` is dlt's retrying session
with an adapter that swaps the phrase for the standard one before any
response hook or status check sees it. dlt gives each request its own hooks,
which replace a session's, so a session hook would never run. The status, URL,
headers, body and retries stay as they were.
"""

from __future__ import annotations

from http.client import responses
from typing import TYPE_CHECKING, override

from dlt.sources.helpers.requests import Client, Session
from requests import PreparedRequest, Response
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.stopping import Stopped, stop_asked

if TYPE_CHECKING:
    from collections.abc import Callable

    # requests declares its parameter types only for type checkers.
    from requests._types import (
        CertType,
        TimeoutType,
        VerifyType,
    )

    from analytics_ingestion.kit.quota import Quota

# As many pooled connections to a host as dlt's own adapter keeps.
MAX_CONNECTIONS = 50
# Seconds to wait before a first retry for an API that refuses requests for a
# minute once its limit is passed. dlt doubles the wait for each of its four
# retries, so they take 75 seconds in all.
MINUTE_BACKOFF = 5


class StandardReasonAdapter(HTTPAdapter):
    quota: Quota | None = None
    stop_asked: Callable[[], bool] | None = None

    @override
    def send(
        self,
        request: PreparedRequest,
        stream: bool = False,
        timeout: TimeoutType = None,
        verify: VerifyType = True,
        cert: CertType = None,
        proxies: dict[str, str] | None = None,
    ) -> Response:
        if self.stop_asked and self.stop_asked():
            raise Stopped
        if self.quota:
            self.quota.check(request.url or "")
        response = super().send(
            request,
            stream=stream,
            timeout=timeout,
            verify=verify,
            cert=cert,
            proxies=proxies,
        )
        # Blank for a status HTTP doesn't name; the error still gives the number.
        response.reason = responses.get(response.status_code, "")
        if self.quota:
            self.quota.observe(request.url or "", response)
        return response


def mounted(session: Session, adapter: HTTPAdapter) -> Session:
    """``session`` sending every request through ``adapter``."""
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    return session


def retrying_session(
    client: Client | None = None, *, quota: Quota | None = None
) -> Session:
    """``client``'s retrying session, or one that leaves status errors to the
    caller as dlt's REST client does, with standard reason phrases."""
    opened = (client or Client(raise_for_status=False)).session
    adapter = StandardReasonAdapter(pool_maxsize=MAX_CONNECTIONS)
    adapter.quota = quota
    adapter.stop_asked = stop_asked()
    return mounted(opened, adapter)
