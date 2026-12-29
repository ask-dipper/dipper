"""Admin GraphQL client with a per-client request, byte and time budget.

A source may read through one client from several threads at once: the
budget and the request stats take a lock. Every ``REPORT_SECONDS`` the client
logs its request stats to ``analytics_ingestion.shopify``, so a long load
shows whether Shopify throttles it or the reads wait on each response.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import NoReturn

from analytics_ingestion.shopify.costs import RequestStats, cost_status
from analytics_ingestion.shopify.errors import (
    AccessDenied,
    BudgetExhausted,
    QueryRejected,
    RetryableSourceError,
    SourceError,
)
from analytics_ingestion.shopify.jsonvalue import (
    JsonObject,
    as_list,
    as_object,
    load_object,
    objects,
)
from analytics_ingestion.shopify.queries import API_VERSION
from analytics_ingestion.shopify.transport import (
    MAX_RESPONSE_BYTES as MAX_RESPONSE_BYTES,
)
from analytics_ingestion.shopify.transport import (
    HttpResponse as HttpResponse,
)
from analytics_ingestion.shopify.transport import (
    Transport as Transport,
)
from analytics_ingestion.shopify.transport import (
    UrllibTransport as UrllibTransport,
)

# Seconds before each retry of a read, unless Shopify asks for longer; a read
# gets six attempts in total. Retry the same page through a short outage rather
# than starting a long load over. Throttled responses (GraphQL
# THROTTLED and HTTP 429) get longer exponential backoff because ShopifyQL
# enforces an unpublished analytical rate limit whose window resets over tens
# of seconds even when the Admin GraphQL leaky bucket reports high capacity.
RETRY_DELAYS = (1.0, 2.0, 5.0, 15.0, 30.0)
THROTTLE_RETRY_DELAYS = (2.0, 4.0, 8.0, 16.0, 32.0)
READ_ATTEMPTS = max(len(RETRY_DELAYS), len(THROTTLE_RETRY_DELAYS)) + 1
# Longest wait for one response, within the client's remaining time budget.
REQUEST_TIMEOUT_SECONDS = 60.0
RETRYABLE_HTTP = {429, 500, 502, 503, 504}
# GraphQL validation codes for a field the API version does not define.
INVALID_FIELD_CODES = frozenset(
    {"undefinedField", "undefinedType", "argumentNotAccepted", "selectionMismatch"}
)
SAFE_ERROR_CODE = re.compile(r"[A-Za-z_]{1,64}")
# Seconds between request-stats lines while a client reads.
REPORT_SECONDS = 60.0

LOG = logging.getLogger("analytics_ingestion.shopify")


def _code_names(codes: Iterable[object]) -> str:
    """Name Shopify error codes in messages; anything else stays out of them."""
    names = {
        code
        if isinstance(code, str) and SAFE_ERROR_CODE.fullmatch(code)
        else "unrecognized"
        for code in codes
        if code is not None
    }
    return ", ".join(sorted(names)) or "none"


@dataclass(frozen=True)
class ExecutionLimits:
    """Runaway guards for one client; not a freshness target."""

    max_requests: int = 5_000
    max_source_bytes: int = 128 * 1024 * 1024
    max_active_seconds: float = 20 * 60


@dataclass
class Budget:
    """Requests, response bytes and active time one client has used.

    ``clock`` and ``sleeper`` are injectable for offline tests.
    """

    limits: ExecutionLimits
    requests_used: int = 0
    bytes_used: int = 0
    clock: Callable[[], float] = time.monotonic
    sleeper: Callable[[float], None] = time.sleep
    started: float = field(default=-1.0)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def __post_init__(self) -> None:
        if self.started < 0:
            self.started = self.clock()

    def remaining_seconds(self, reserve_seconds: float = 0.0) -> float:
        remaining = self.limits.max_active_seconds - (self.clock() - self.started)
        if remaining <= reserve_seconds:
            raise BudgetExhausted("Execution time limit reached")
        return remaining

    def take_request(self) -> None:
        self.remaining_seconds()
        with self._lock:
            if self.requests_used >= self.limits.max_requests:
                raise BudgetExhausted("Request limit reached")
            self.requests_used += 1

    def add_bytes(self, count: int) -> None:
        with self._lock:
            self.bytes_used += count
            used = self.bytes_used
        if used > self.limits.max_source_bytes:
            raise BudgetExhausted("Source data limit reached")

    def wait(self, seconds: float) -> None:
        self.remaining_seconds(reserve_seconds=seconds)
        self.sleeper(seconds)


@dataclass
class PointGate:
    """Only requests sent to Shopify reserve points. Wake waiting readers
    when a reply refunds the difference between requested and actual cost."""

    budget: Budget
    level: float | None = None
    maximum: float = 0.0
    rate: float = 0.0
    at: float = 0.0
    in_flight: float = 0.0
    _probing: bool = False
    costs: dict[str, float] = field(default_factory=dict[str, float])
    _changed: threading.Condition = field(
        default_factory=threading.Condition, repr=False
    )

    def admit(self, path: str) -> float:
        """Recheck credit under the lock before each send, even after a wakeup."""
        while True:
            with self._changed:
                # Let one reader learn the bucket before the rest start.
                while self._probing:
                    self._changed.wait(self.budget.remaining_seconds())
                if self.level is None:
                    self._probing = True
                    return 0.0
                if self.rate <= 0:
                    return 0.0
                estimate = self.costs.get(path, max(self.costs.values(), default=0.0))
                cost = min(estimate, self.maximum)
                now = self.budget.clock()
                level = min(self.maximum, self.level + (now - self.at) * self.rate)
                if level >= cost:
                    self.level, self.at = level - cost, now
                    self.in_flight += cost
                    return cost
                delay = (cost - level) / self.rate
                if self.in_flight:
                    self._changed.wait(min(delay, self.budget.remaining_seconds()))
                    continue
            self.budget.wait(delay)

    def settle(self, path: str, reserved: float, result: JsonObject | None) -> None:
        """Release a query's reservation and learn from its answer, if any."""
        with self._changed:
            if self._probing:
                self._probing = False
                self.level = 0.0  # No pacing if the response omits the rate.
            self.in_flight = max(0.0, self.in_flight - reserved)
            self._changed.notify_all()
            parsed = None if result is None else cost_status(result)
            if parsed is None:
                return
            cost, status = parsed
            requested = cost.get("requestedQueryCost")
            if isinstance(requested, int | float) and requested > 0:
                self.costs[path] = float(requested)
            available = status.get("currentlyAvailable")
            maximum = status.get("maximumAvailable")
            rate = status.get("restoreRate")
            if not isinstance(available, int | float) or not isinstance(
                rate, int | float
            ):
                return
            self.rate = float(rate)
            self.maximum = (
                float(maximum) if isinstance(maximum, int | float) else float(available)
            )
            self.level, self.at = float(available) - self.in_flight, self.budget.clock()


class ShopifyClient:
    def __init__(
        self,
        shop_domain: str,
        access_token: str | Callable[[], str],
        budget: Budget,
        transport: Transport | None = None,
    ) -> None:
        self.shop_domain = shop_domain
        # A callable gives the token for each request, renewing it as needed.
        self._token = access_token
        self.budget = budget
        self.transport: Transport = transport or UrllibTransport()
        self.stats = RequestStats()
        self._reported = budget.clock()
        self._report_lock = threading.Lock()
        self.gate = PointGate(budget)
        self.url = f"https://{shop_domain}/admin/api/{API_VERSION}/graphql.json"

    def query(
        self,
        document: str,
        variables: Mapping[str, object] | None = None,
        *,
        path: str = "graphql",
    ) -> JsonObject:
        """Return ``data`` of a complete response; partial responses are rejected."""
        body = json.dumps({"query": document, "variables": dict(variables or {})})
        last: SourceError = RetryableSourceError("No attempt made")
        for attempt in range(READ_ATTEMPTS):
            reserved = self.gate.admit(path)
            answer: list[JsonObject] = []
            try:
                token = self._token if isinstance(self._token, str) else self._token()
                self.budget.take_request()
                response = self.transport.post(
                    self.url,
                    body.encode(),
                    {
                        "Content-Type": "application/json",
                        "X-Shopify-Access-Token": token,
                    },
                    timeout=min(
                        REQUEST_TIMEOUT_SECONDS, self.budget.remaining_seconds()
                    ),
                )
                self.stats.record(path)
                self._report()
                self.budget.add_bytes(len(response.body))
                self.budget.remaining_seconds()
                return self._parse(response, answer)
            except RetryableSourceError as error:
                last = error
                delays = THROTTLE_RETRY_DELAYS if error.throttled else RETRY_DELAYS
                if attempt >= len(delays):
                    raise
            finally:
                self.gate.settle(path, reserved, answer[0] if answer else None)
            self.budget.wait(max(delays[attempt], last.wait))
        raise last

    def _report(self) -> None:
        """Log the stats when ``REPORT_SECONDS`` have passed since the last line."""
        with self._report_lock:
            now = self.budget.clock()
            if now - self._reported < REPORT_SECONDS:
                return
            self._reported = now
        LOG.info("Shopify %s", self.stats.summary())

    def nodes(
        self, document: str, ids: Sequence[str], *, path: str
    ) -> list[JsonObject | None]:
        """The ``nodes`` of ``document``, which takes ``$ids``, in the order of
        ``ids``; a record that no longer exists reads as None. A response with
        another count or identity fails."""
        data = self.query(document, {"ids": list(ids)}, path=path)
        found = as_list(data.get("nodes"), "nodes")
        if len(found) != len(ids):
            raise SourceError("Direct read returned a different node count")
        result: list[JsonObject | None] = []
        for wanted, node in zip(ids, found, strict=True):
            if node is None:
                result.append(None)
                continue
            item = as_object(node, "node")
            if item.get("id") != wanted:
                raise SourceError("Direct read returned another identity")
            result.append(item)
        return result

    def _parse(self, response: HttpResponse, answer: list[JsonObject]) -> JsonObject:
        """``data`` of ``response``; the parsed body goes into ``answer`` for
        the gate, whether or not the query succeeded."""
        self._check_status(response)
        result = load_object(response.body, "GraphQL response")
        answer.append(result)
        self.stats.record_cost(result)
        errors = result.get("errors")
        if errors:
            self._raise_graphql_errors(result, errors)
        # An exact count or a complete page can still cover the wrong period
        # if Shopify ignored a filter. Diagnostics can echo the input query.
        extensions = as_object(result.get("extensions", {}), "extensions")
        for entry in objects(extensions.get("search", []), "extensions.search"):
            warnings = objects(entry.get("warnings", []), "extensions.search.warnings")
            if warnings:
                # Only report known names: even a field may echo the query.
                fields = [
                    key
                    for key in ("id", "created_at", "updated_at")
                    if any(w.get("field") == key for w in warnings)
                ]
                detail = f" for {', '.join(fields)}" if fields else ""
                raise SourceError(
                    f"Shopify returned a search warning{detail}. Verify the filters"
                )
        return as_object(result.get("data"), "data")

    def _check_status(self, response: HttpResponse) -> None:
        """Raise for any HTTP status or API version other than a served 200."""
        if response.status in RETRYABLE_HTTP:
            wait = 1.0
            if response.retry_after and response.retry_after.isdigit():
                wait = float(response.retry_after)
            throttled = response.status == 429
            if throttled:
                self.stats.record_throttle()
            raise RetryableSourceError(
                f"Shopify HTTP {response.status}", wait, throttled=throttled
            )
        if response.status in {401, 403}:
            raise SourceError(f"Shopify denied access (HTTP {response.status})")
        if response.status != 200:
            raise SourceError(f"Shopify HTTP {response.status}")
        if response.served_version != API_VERSION:
            raise SourceError("Shopify served an unexpected API version")

    def _raise_graphql_errors(self, result: JsonObject, errors: object) -> NoReturn:
        """Raise the error that the response's GraphQL error codes call for."""
        codes = {
            as_object(error.get("extensions", {}), "extensions").get("code")
            for error in objects(errors, "errors")
        }
        if codes == {"THROTTLED"}:
            self.stats.record_throttle()
            raise RetryableSourceError(
                "Shopify throttled the request",
                self._throttle_wait(result),
                throttled=True,
            )
        # A GraphQL read can report the equivalent of HTTP 500 inside a 200.
        # Discard partial data and retry this same page within the original budget.
        if codes == {"INTERNAL_SERVER_ERROR"}:
            raise RetryableSourceError("Shopify reported an internal server error")
        if "ACCESS_DENIED" in codes:
            raise AccessDenied("Shopify denied access to a selected field")
        if codes & INVALID_FIELD_CODES:
            raise QueryRejected("Shopify rejected a selected field")
        raise SourceError(
            f"GraphQL rejected the request (codes: {_code_names(codes)});"
            " inspect query and scopes"
        )

    @staticmethod
    def _throttle_wait(result: JsonObject) -> float:
        parsed = cost_status(result)
        if parsed is None:
            return 2.0
        cost, status = parsed
        requested = cost.get("requestedQueryCost")
        available, rate = status.get("currentlyAvailable"), status.get("restoreRate")
        if (
            isinstance(requested, int | float)
            and isinstance(available, int | float)
            and isinstance(rate, int | float)
            and rate > 0
        ):
            return max(1.0, (float(requested) - float(available)) / float(rate) + 0.5)
        return 2.0
