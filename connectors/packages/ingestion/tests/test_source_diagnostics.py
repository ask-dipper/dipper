"""An API may repeat a credential in a diagnostic, including a failed sign-in."""

import io
import json
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import quote_plus

import pytest
import requests
from analytics_client_config import CONNECTORS
from dlt.extract.exceptions import ResourceExtractionError

from analytics_ingestion.ga4 import source as ga4
from analytics_ingestion.google_ads import source as google
from analytics_ingestion.klaviyo import api as klaviyo
from analytics_ingestion.meta_ads import graph as meta
from analytics_ingestion.northbeam import source as northbeam
from analytics_ingestion.tiktok_ads import source as tiktok
from analytics_ingestion.veracore import api, reports
from analytics_ingestion.veracore.source_declaration import SETTINGS as VERACORE
from tests.conftest import ThrottledAdapter
from tests.source_environment import (
    SETTINGS,
    VERACORE_CONNECTION,
    VERACORE_HOST,
    write_settings,
)
from tests.veracore_fakes import environment

VALUE = "made+up/for-tests=="
ECHO = f"Denied {VALUE} and {quote_plus(VALUE)}"


def _reply(body: object, status: int = 400) -> requests.Response:
    response = requests.Response()
    response.status_code = status
    response.url = "https://example.test/api/rows"
    headers = (
        {"Access-Token": VALUE}
        if status == 200
        else {"Authorization": f"Bearer {VALUE}"}
    )
    response.request = requests.Request("GET", response.url, headers=headers).prepare()
    response.raw = io.BytesIO(json.dumps(body).encode())
    return response


def _safe(problem: Exception) -> None:
    text = str(problem)
    assert "Denied" in text
    assert VALUE not in text
    assert quote_plus(VALUE) not in text


def test_meta_error_keeps_its_code_and_masks_a_bearer_token() -> None:
    response = _reply({"error": {"message": ECHO, "code": 17}})
    with pytest.raises(meta.MetaApiError) as caught:
        meta.check(response)
    assert caught.value.code == 17
    _safe(caught.value)


def test_google_error_masks_a_bearer_token() -> None:
    with pytest.raises(google.GoogleAdsError) as caught:
        google.check(_reply({"error": {"message": ECHO}}))
    _safe(caught.value)


def test_tiktok_masks_its_access_token_header_on_a_200_error() -> None:
    with pytest.raises(tiktok.TikTokError) as caught:
        tiktok.check(_reply({"code": 19, "message": ECHO}, 200))
    _safe(caught.value)


def test_tiktok_keeps_the_http_status_but_hides_the_token_in_the_reason() -> None:
    response = _reply({}, 403)
    response.reason = ECHO
    del response.request.headers["Authorization"]
    response.request.headers["access-token"] = VALUE.encode()
    with pytest.raises(requests.HTTPError) as caught:
        tiktok.check(response)
    assert caught.value.response is response
    assert "403" in str(caught.value)
    _safe(caught.value)


def test_klaviyo_masks_its_private_key_in_error_details(
    throttled_adapter: ThrottledAdapter,
) -> None:
    _ = throttled_adapter(
        "a.klaviyo.com", json.dumps({"errors": [{"detail": ECHO}]}), [403]
    )
    with pytest.raises(requests.HTTPError) as caught:
        _ = list(klaviyo.documents(klaviyo.rest_client(VALUE), "events"))
    _safe(caught.value)


def test_veracore_masks_a_password_sent_in_the_login_body(
    throttled_adapter: ThrottledAdapter, tmp_path: Path
) -> None:
    settings = {**SETTINGS[f"veracore_{VERACORE_CONNECTION}"], "password": VALUE}
    _ = throttled_adapter(VERACORE_HOST, json.dumps({"Error": ECHO}))
    with pytest.raises(ValueError) as caught:
        _ = api.sign_in(
            environment(tmp_path, settings), VERACORE.connection(VERACORE_CONNECTION)
        )
    _safe(caught.value)


def test_veracore_masks_an_issued_token_in_api_and_report_errors(
    throttled_adapter: ThrottledAdapter,
) -> None:
    with pytest.raises(ValueError) as caught:
        _ = api.refuse_errors(_reply({"Error": ECHO}))
    _safe(caught.value)
    _ = throttled_adapter(VERACORE_HOST, json.dumps({"Error": ECHO}), [403])
    with pytest.raises(ValueError) as report:
        _ = reports.Api(api.base_url(VERACORE_HOST), VALUE).ask("api/reports")
    _safe(report.value)


def test_debugging_a_source_does_not_print_its_credentials() -> None:
    moment = datetime(2025, 1, 1, tzinfo=UTC)
    asked = reports.Asked({"password": VALUE}, (moment, moment), moment.date())
    assert VALUE not in repr(asked)
    assert VALUE not in repr(reports.Api("https://example.test/", VALUE))
    assert VALUE not in repr(klaviyo.Settings(VALUE, None))


def test_ga4_masks_a_bearer_token() -> None:
    response = _reply({"error": {"message": ECHO}}, 401)
    with pytest.raises(ga4.Ga4Error, match="HTTP 401") as caught:
        ga4.check(response)
    assert caught.value.response is response
    _safe(caught.value)


def test_northbeam_masks_its_api_key(
    throttled_adapter: ThrottledAdapter, tmp_path: Path
) -> None:
    settings = {**SETTINGS["northbeam"], "api_key": VALUE}
    env = write_settings(tmp_path, {"northbeam": settings})
    _ = throttled_adapter("api.northbeam.io", json.dumps({"detail": ECHO}), [401])
    day = date(2026, 1, 1)
    with pytest.raises(ResourceExtractionError, match="HTTP 401") as caught:
        _ = list(northbeam.read(env, (day, day)))
    _safe(caught.value)


def test_every_connector_accounts_for_provider_diagnostics() -> None:
    echo_cases = {
        "ga4": test_ga4_masks_a_bearer_token,
        "google_ads": test_google_error_masks_a_bearer_token,
        "klaviyo": test_klaviyo_masks_its_private_key_in_error_details,
        "meta_ads": test_meta_error_keeps_its_code_and_masks_a_bearer_token,
        "northbeam": test_northbeam_masks_its_api_key,
        "tiktok_ads": test_tiktok_masks_its_access_token_header_on_a_200_error,
        "veracore": test_veracore_masks_an_issued_token_in_api_and_report_errors,
    }
    without_diagnostics = {
        # SQL drivers, not HTTP responses.
        "bigquery",
        "snowflake",
        # dlt handles HTTP failures; the connector doesn't quote the body.
        "fairing",
        "google_search_console",
        "gorgias",
        "impact_radius",
        "loop_returns",
        "okendo",
        "postscript",
        "rivo",
        # Custom failures use status codes or local instructions.
        "extensiv",  # Sign-in status or missing token.
        "google_sheets",  # Spreadsheet access instructions.
        "roster",  # Rewards timeout or HTTP status.
        "shopify",  # GraphQL codes, not provider messages.
    }
    assert set(CONNECTORS.values()) - without_diagnostics == echo_cases.keys(), (
        "Add an echo test using _safe to echo_cases, or explain why the connector "
        "doesn't quote provider errors in without_diagnostics."
    )
