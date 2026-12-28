"""Patreon campaigns, tiers, members, pledge events and posts come through
staging with campaign-joined currency scaling for tiers and members,
event-currency scaling (including zero-decimal JPY/KRW) for pledge events, and
UTC timestamps."""

from decimal import Decimal
from pathlib import Path

import pytest

from tests.model_build import Staging, raw_tables, rows, utc

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt("source:patreon+")

ROWS = """
insert into raw_patreon.campaigns by name
select * from (values
    ('c_usd', 'USD Creator', 'usd', 2, timestamptz '2026-12-05 02:00:00-05:00'),
    ('c_jpy', 'JPY Creator', 'jpy', 1, timestamptz '2026-12-05 09:00:00+00:00'),
    ('c_null', 'Unknown Currency', null, 0, timestamptz '2026-12-05 09:00:00+00:00')
) as c(id, name, currency, patron_count, created_at);

insert into raw_patreon.tiers by name
select * from (values
    ('t_usd', 'c_usd', 'Gold', 1500, timestamptz '2026-12-05 02:00:00-05:00'),
    ('t_jpy', 'c_jpy', 'Yen Tier', 1000, timestamptz '2026-12-05 09:00:00+00:00'),
    ('t_null', 'c_null', 'No Currency', 1000, timestamptz '2026-12-05 09:00:00+00:00')
) as t(id, campaign_id, title, amount_cents, created_at);

insert into raw_patreon.members by name
select * from (values
    (
        'm_usd',
        'c_usd',
        'u1',
        'active_patron',
        1500,
        1500,
        4500,
        timestamptz '2026-12-05 02:00:00-05:00'
    ),
    (
        'm_jpy',
        'c_jpy',
        'u2',
        'active_patron',
        1000,
        1000,
        3000,
        timestamptz '2026-12-05 09:00:00+00:00'
    )
) as m(
    id,
    campaign_id,
    user_id,
    patron_status,
    currently_entitled_amount_cents,
    will_pay_amount_cents,
    campaign_lifetime_support_cents,
    last_charge_date
);

-- Patron paid in KRW for a USD campaign; pledge_events uses the event currency.
insert into raw_patreon.pledge_events by name
select * from (values
    (
        'e_krw',
        'c_usd',
        'm_usd',
        'subscription',
        'krw',
        20000,
        'Paid',
        timestamptz '2026-12-05 02:00:00-05:00'
    ),
    (
        'e_usd',
        'c_usd',
        'm_usd',
        'pledge_start',
        'usd',
        1500,
        'Paid',
        timestamptz '2026-12-05 09:00:00+00:00'
    )
) as e(
    id,
    campaign_id,
    member_id,
    type,
    currency_code,
    amount_cents,
    payment_status,
    date
);

insert into raw_patreon.posts by name
select * from (values
    ('post_1', 'c_usd', 'Update', true, timestamptz '2026-12-05 02:00:00-05:00')
) as p(id, campaign_id, title, is_public, published_at);
"""


def test_patreon_stages_every_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "patreon.duckdb"
    _ = Staging(("patreon",), "patreon", raw_tables("patreon") + ROWS).build(
        monkeypatch, database
    )

    def staged(model: str, columns: str) -> list[tuple[object, ...]]:
        return rows(
            database,
            f"select {columns} from patreon_staging.stg_patreon__{model} order by all",
        )

    assert staged("campaigns", "campaign_id, currency_code, created_at") == [
        ("c_jpy", "JPY", utc(2026, 12, 5, 9)),
        ("c_null", None, utc(2026, 12, 5, 9)),
        ("c_usd", "USD", utc(2026, 12, 5, 7)),
    ]
    assert staged("tiers", "tier_id, currency_code, tier_price_amount, created_at") == [
        ("t_jpy", "JPY", Decimal("1000"), utc(2026, 12, 5, 9)),
        ("t_null", None, None, utc(2026, 12, 5, 9)),
        ("t_usd", "USD", Decimal("15"), utc(2026, 12, 5, 7)),
    ]
    assert staged(
        "members",
        "member_id, currency_code, currently_entitled_amount, "
        "campaign_lifetime_support_amount, last_charged_at",
    ) == [
        ("m_jpy", "JPY", Decimal("1000"), Decimal("3000"), utc(2026, 12, 5, 9)),
        ("m_usd", "USD", Decimal("15"), Decimal("45"), utc(2026, 12, 5, 7)),
    ]
    assert staged(
        "pledge_events",
        "pledge_event_id, currency_code, event_amount, occurred_at",
    ) == [
        ("e_krw", "KRW", Decimal("20000"), utc(2026, 12, 5, 7)),
        ("e_usd", "USD", Decimal("15"), utc(2026, 12, 5, 9)),
    ]
    assert staged("posts", "post_id, campaign_id, is_public, published_at") == [
        ("post_1", "c_usd", True, utc(2026, 12, 5, 7))
    ]
