"""An API may repeat a credential in a diagnostic, including a failed sign-in."""

import io
import json
from datetime import UTC, date, datetime
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote_plus

import pytest
import requests
from analytics_client_config import CONNECTORS
from dlt.extract.exceptions import ResourceExtractionError
from requests.adapters import HTTPAdapter

from analytics_ingestion.ga4 import source as ga4
from analytics_ingestion.google_ads import source as google
from analytics_ingestion.kit import gcs
from analytics_ingestion.kit.redaction import redact_response
from analytics_ingestion.klaviyo import api as klaviyo
from analytics_ingestion.meta_ads import graph as meta
from analytics_ingestion.northbeam import source as northbeam
from analytics_ingestion.northbeam_touchpoints import source as touchpoints
from analytics_ingestion.retailnext import api as retailnext
from analytics_ingestion.tiktok_ads import source as tiktok
from analytics_ingestion.veracore import api, reports
from analytics_ingestion.veracore.settings import SETTINGS as VERACORE
from tests.conftest import ThrottledAdapter
from tests.source_environment import (
    SETTINGS,
    VERACORE_CONNECTION,
    VERACORE_HOST,
    write_settings,
)
from tests.test_gcs import serve
from tests.test_http_reasons import Held
from tests.test_northbeam import FakeNorthbeam, sale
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
    _safe_chain(problem)


def _safe_chain(problem: BaseException) -> None:
    pending = [problem]
    seen: set[BaseException] = set()
    while pending:
        error = pending.pop()
        if error in seen:
            continue
        seen.add(error)
        assert VALUE not in str(error)
        assert VALUE.replace("/", r"\/") not in str(error)
        assert quote_plus(VALUE) not in str(error)
        pending.extend(
            linked
            for linked in (error.__context__, error.__cause__)
            if linked is not None
        )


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


@pytest.mark.parametrize("errors", [[], "nope", ["nope"]])
def test_klaviyo_hides_the_key_in_the_http_reason(
    monkeypatch: pytest.MonkeyPatch,
    errors: object,
) -> None:
    def send(
        _: HTTPAdapter, request: requests.PreparedRequest, **__: object
    ) -> requests.Response:
        response = _reply({"errors": errors}, 403)
        response.request = request
        response.reason = ECHO
        return response

    monkeypatch.setattr(HTTPAdapter, "send", send)
    with pytest.raises(requests.HTTPError, match="403.*api/rows") as caught:
        _ = list(klaviyo.documents(klaviyo.rest_client(VALUE), "events"))
    _safe_chain(caught.value)


def _northbeam_failure(tmp_path: Path, match: str) -> ResourceExtractionError:
    settings = {**SETTINGS["northbeam"], "api_key": VALUE}
    env = write_settings(tmp_path, {"northbeam": settings})
    day = date(2026, 1, 1)
    with pytest.raises(ResourceExtractionError, match=match) as caught:
        _ = list(northbeam.read(env, (day, day)))
    return caught.value


def test_northbeam_masks_its_api_key(
    throttled_adapter: ThrottledAdapter, tmp_path: Path
) -> None:
    body = json.dumps({"detail": ECHO}).replace("/", r"\/")
    _ = throttled_adapter("api.northbeam.io", body, [401])
    _safe(_northbeam_failure(tmp_path, "HTTP 401"))


@pytest.mark.parametrize(
    "encoded",
    [
        r"made\u002Bup/for-tests==",
        r"made+up\u002ffor-tests==",
        "made%2bup%2Ffor-tests%3d%3D",
    ],
)
def test_northbeam_masks_alternate_encodings(
    throttled_adapter: ThrottledAdapter, tmp_path: Path, encoded: str
) -> None:
    _ = throttled_adapter(
        "api.northbeam.io", '{"detail":"Denied ' + encoded + '"}', [401]
    )
    problem = _northbeam_failure(tmp_path, "HTTP 401")
    _safe(problem)
    assert encoded not in str(problem)


def test_northbeam_masks_the_key_in_a_failed_poll(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = FakeNorthbeam([[]], status={"error": ECHO}, pending=0).install(monkeypatch)
    error = _northbeam_failure(tmp_path, "export-1")
    _safe_chain(error)
    assert "Denied" not in str(error)


def test_northbeam_hides_the_poll_url_on_transport_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = FakeNorthbeam([[]], export_id=quote_plus(VALUE), poll_error=True).install(
        monkeypatch
    )
    problem = _northbeam_failure(tmp_path, "poll failed: RequestException")
    _safe_chain(problem)


def test_northbeam_masks_only_the_secret_parts_of_a_file_link(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = FakeNorthbeam(
        [[]],
        folder="2026-01-01/abc123",
        signature="abc123&day=2026-01-01&X-Amz-SignedHeaders=sales",
        header=["oops"],
        pending=0,
    ).install(monkeypatch)
    problem = _northbeam_failure(tmp_path, "/2026-01-01/.*/sales-0.csv")
    assert "abc123" not in str(problem)


def test_a_body_nested_too_deeply_to_parse_is_still_masked() -> None:
    deep = "[" * 200_000
    response = _reply({})
    response.raw = io.BytesIO(f'{deep}"{VALUE}"'.encode())
    assert VALUE not in redact_response(response)


def test_a_masked_body_keeps_its_letters() -> None:
    said = redact_response(_reply({"message": f"Accès refusé {VALUE}"}))
    assert "Accès refusé" in said
    assert VALUE not in said


def test_northbeam_masks_the_export_id_on_timeout(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(northbeam, "EXPORT_TIMEOUT_SECONDS", -1)
    _ = FakeNorthbeam([[]], export_id=quote_plus(VALUE)).install(monkeypatch)
    _safe_chain(_northbeam_failure(tmp_path, "not ready"))


@pytest.mark.parametrize("status", [200, 403])
def test_northbeam_never_echoes_a_signed_query(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, status: int
) -> None:
    _ = FakeNorthbeam(
        [[]], file_status=status, signature=quote_plus(VALUE), header=[ECHO], pending=0
    ).install(monkeypatch)
    error = _northbeam_failure(tmp_path, "sales-0.csv")
    _safe_chain(error)
    assert f"HTTP {status}" in str(error)


@pytest.mark.parametrize("field", ["date", "attribution_model"])
def test_northbeam_never_echoes_invalid_file_data(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, field: str
) -> None:
    row = sale("2026-01-01")
    row[field] = ECHO
    _ = FakeNorthbeam([[row]], signature=quote_plus(VALUE), pending=0).install(
        monkeypatch
    )
    _safe_chain(_northbeam_failure(tmp_path, "sales-0.csv"))


@pytest.mark.parametrize("folder", [VALUE, quote_plus(VALUE)])
def test_northbeam_masks_a_key_in_the_file_path(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, folder: str
) -> None:
    _ = FakeNorthbeam([[]], folder=folder, header=["oops"], pending=0).install(
        monkeypatch
    )
    _safe_chain(_northbeam_failure(tmp_path, "sales-0.csv"))


def test_northbeam_hides_the_signed_query_on_transport_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = FakeNorthbeam(
        [[]], signature=quote_plus(VALUE), transport_error=True, pending=0
    ).install(monkeypatch)
    _safe_chain(_northbeam_failure(tmp_path, "sales-0.csv"))


def test_touchpoints_hides_echoed_key(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    response = _reply({"message": ECHO})
    urls = serve(monkeypatch, [response])
    day = date(2025, 1, 1)
    with (
        patch.object(gcs, "service_account_credentials", return_value=Held()),
        pytest.raises(
            ResourceExtractionError, match="GCS object listing failed"
        ) as caught,
    ):
        _ = list(touchpoints.read(write_settings(tmp_path), (day, day)))
    assert len(urls) == 1
    _safe_chain(caught.value)


@pytest.mark.parametrize("status", [200, 403, 307])
def test_retailnext_hides_subscription_and_token(
    throttled_adapter: ThrottledAdapter, status: int
) -> None:
    _ = throttled_adapter(
        "example.api.retailnext.net", json.dumps({"error": ECHO}), [status]
    )
    with (
        retailnext.connection({"access_key": VALUE, "secret_key": VALUE}) as session,
        pytest.raises((ValueError, RuntimeError), match="RetailNext") as caught,
    ):
        _ = retailnext.stores(session, "example", "UTC")
    _safe_chain(caught.value)
    assert "example" not in str(caught.value)


def test_prequel_drops_private_provider_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import date

    from analytics_ingestion.kit.gcs import Bucket
    from analytics_ingestion.postscript_prequel.delivery import Export
    from analytics_ingestion.postscript_prequel.models import MODELS

    def denied(_self: Bucket, _prefix: str) -> None:
        raise RuntimeError(ECHO)

    monkeypatch.setattr(Bucket, "list", denied)
    export = Export(Bucket("fixture", {}), "", False)
    day = date(2024, 1, 1)
    with pytest.raises(RuntimeError, match="delivery missing") as problem:
        _ = list(export.read(MODELS["dim_subscribers"], (day, day)))
    _safe_chain(problem.value)


def test_every_connector_accounts_for_provider_diagnostics() -> None:
    echo_cases = {
        "postscript_prequel": test_prequel_drops_private_provider_errors,
        "ga4": test_ga4_masks_a_bearer_token,
        "google_ads": test_google_error_masks_a_bearer_token,
        "klaviyo": test_klaviyo_masks_its_private_key_in_error_details,
        "meta_ads": test_meta_error_keeps_its_code_and_masks_a_bearer_token,
        "northbeam": test_northbeam_masks_its_api_key,
        "northbeam_touchpoints": test_touchpoints_hides_echoed_key,
        "retailnext": test_retailnext_hides_subscription_and_token,
        "tiktok_ads": test_tiktok_masks_its_access_token_header_on_a_200_error,
        "veracore": test_veracore_masks_an_issued_token_in_api_and_report_errors,
    }
    # Exemptions cover error bodies only. A default dlt/requests HTTP error
    # quotes the reason phrase, which test_http_reasons.py covers, and the URL.
    without_diagnostics = {
        "bill",
        # SQL drivers, not HTTP responses.
        "bigquery",
        "snowflake",
        # dlt handles HTTP failures; the connector doesn't quote the body.
        "fairing",
        "google_search_console",
        "gorgias",
        "gumroad",
        "impact_radius",
        "loop_returns",
        "okendo",
        "patreon",
        "paypal_pos",
        "postscript",
        "rivo",
        "square",
        "squarespace",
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
