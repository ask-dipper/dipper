"""The short-lived Admin API token of an app made in Shopify's Dev Dashboard."""

from __future__ import annotations

import threading
from urllib.parse import urlencode

from analytics_ingestion.shopify.client import RETRYABLE_HTTP, Budget, Transport
from analytics_ingestion.shopify.errors import RetryableSourceError, SourceError
from analytics_ingestion.shopify.jsonvalue import load_object, required_str
from analytics_ingestion.shopify.settings import AppCredentials

RENEW_EARLY_SECONDS = 5 * 60.0
SIGN_IN_TIMEOUT_SECONDS = 60.0


class AppToken:
    """Signs in with the client credentials grant, and again before the token
    expires: Shopify's lasts 24 hours. The client's readers share one token.

    A failure the client may retry raises ``RetryableSourceError``, so its own
    attempts and budget bound the sign-in. Errors never repeat a secret."""

    def __init__(
        self,
        shop_domain: str,
        app: AppCredentials,
        budget: Budget,
        transport: Transport,
    ) -> None:
        self._url = f"https://{shop_domain}/admin/oauth/access_token"
        self._app = app
        self._budget = budget
        self._transport = transport
        self._lock = threading.Lock()
        self._token = ""
        self._renew_at = 0.0

    def __call__(self) -> str:
        with self._lock:
            if not self._token or self._budget.clock() >= self._renew_at:
                self._sign_in()
            return self._token

    def _sign_in(self) -> None:
        self._budget.take_request()
        asked = self._budget.clock()
        response = self._transport.post(
            self._url,
            urlencode(
                {
                    "grant_type": "client_credentials",
                    "client_id": self._app.client_id,
                    "client_secret": self._app.client_secret,
                }
            ).encode(),
            {
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
            timeout=min(SIGN_IN_TIMEOUT_SECONDS, self._budget.remaining_seconds()),
        )
        if response.status in RETRYABLE_HTTP:
            after = response.retry_after or ""
            raise RetryableSourceError(
                f"Shopify app sign-in failed: HTTP {response.status}",
                float(after) if after.isdigit() else 1.0,
                throttled=response.status == 429,
            )
        if response.status != 200:
            raise SourceError(
                f"Shopify refused the app's sign-in (HTTP {response.status})."
                " Check the client ID and secret, that the app is installed on"
                " the store, and that both belong to the same organization"
            )
        self._budget.add_bytes(len(response.body))
        body = load_object(response.body, "app sign-in response")
        token, lasts = required_str(body, "access_token"), body.get("expires_in")
        if type(lasts) is not int or lasts <= 0:
            raise SourceError("Shopify app sign-in gave no token lifetime")
        self._token = token
        # Shopify may hand back a token it issued earlier, with little time left.
        self._renew_at = asked + max(lasts - RENEW_EARLY_SECONDS, lasts / 2)
