"""Fairing comes through staging renamed, typed and keyed. The loader keeps
Fairing's values as text and its times as timestamps; staging gives each value
its real type."""

from decimal import Decimal
from pathlib import Path

import pytest

from tests.model_build import Staging, raw_row, raw_tables, rows

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt("+stg_fairing__responses", "+stg_fairing__questions")
RESPONSE = {
    "id": "'r1'",
    "response_id": "'7'",
    "question_id": "'12'",
    "question": "'How did you hear about us?'",
    "question_type": "'single_response'",
    "response": "'Podcast'",
    "other": "'false'",
    "available_responses": """'["Podcast", "Instagram"]'""",
    "clarification_question": "'false'",
    "inserted_at": "timestamptz '2026-01-01 09:00:00+00'",
    "updated_at": "timestamptz '2026-01-02 10:00:00+00'",
    "response_provided_at": "timestamptz '2026-01-01 08:59:59+00'",
    "customer_id": "'5550001'",
    "customer_order_count": "'1'",
    "order_id": "'4440001'",
    "order_total": "'120.50'",
    "order_total_usd": "'120.5'",
    "order_currency_code": "'USD'",
}
QUESTION = {
    "id": "'12'",
    "prompt": "'How did you hear about us?'",
    "allow_other": "'true'",
    "responses": """'[{"id": 7, "value": "Podcast"}]'""",
    "inserted_at": "timestamptz '2025-01-01 00:00:00+00'",
}


STAGING = Staging(
    ("fairing",),
    namespace="fairing",
    raw=raw_tables("fairing")
    + raw_row("raw_fairing.responses", RESPONSE)
    + raw_row("raw_fairing.questions", QUESTION),
)


def test_text_becomes_typed_and_keyed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = tmp_path / "fairing.duckdb"
    _ = STAGING.build(monkeypatch, raw)

    assert rows(
        raw,
        "select response_id, question_id, answer, answer_option_id, is_other, "
        "answer_options, cast(answered_at as varchar), cast(updated_at as varchar), "
        "customer_order_count, order_total_amount, typeof(order_total_amount) "
        "from fairing_staging.stg_fairing__responses",
    ) == [
        ("r1", 12, "Podcast", 7, False, '["Podcast", "Instagram"]')
        + ("2026-01-01 08:59:59", "2026-01-02 10:00:00", 1)
        + (Decimal("120.5"), "DECIMAL(38,9)")
    ]
    assert rows(
        raw,
        "select question_id, allows_other, answer_options, "
        "cast(inserted_at as varchar), published_at "
        "from fairing_staging.stg_fairing__questions",
    ) == [(12, True, '[{"id": 7, "value": "Podcast"}]', "2025-01-01 00:00:00", None)]
