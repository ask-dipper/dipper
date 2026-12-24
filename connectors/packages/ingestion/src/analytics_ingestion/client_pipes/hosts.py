"""Send a pipe's requests only to the hosts its file lists.

``bound_session`` is dlt's retrying session with an adapter that refuses any
request to another host or over plain HTTP before it leaves the process,
redirects and pagination links included. A deployment may also route runs
through an egress proxy; this check holds without one.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, override
from urllib.parse import urlsplit

from dlt.sources.helpers.requests import Client, Session
from requests import PreparedRequest, Response
from requests.exceptions import InvalidURL

from analytics_ingestion.kit.http import StandardReasonAdapter, mounted

if TYPE_CHECKING:
    # requests declares its parameter types only for type checkers.
    from requests._types import (
        CertType,
        TimeoutType,
        VerifyType,
    )


class HostRefused(InvalidURL):
    """A request to a host the pipe doesn't list. Never retried."""


class HostBoundAdapter(StandardReasonAdapter):
    def __init__(self, hosts: frozenset[str]) -> None:
        super().__init__()
        self.hosts: frozenset[str] = hosts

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
        parts = urlsplit(request.url or "")
        if parts.scheme != "https" or parts.hostname not in self.hosts:
            raise HostRefused(
                f"The pipe may reach only {', '.join(sorted(self.hosts))} over "
                f"https, not {parts.scheme}://{parts.hostname}"
            )
        return super().send(request, stream, timeout, verify, cert, proxies)


def bound_session(hosts: frozenset[str]) -> Session:
    """A retrying session, as dlt's REST client makes, bound to ``hosts``."""
    session = Client(raise_for_status=False).session
    return mounted(session, HostBoundAdapter(hosts))
