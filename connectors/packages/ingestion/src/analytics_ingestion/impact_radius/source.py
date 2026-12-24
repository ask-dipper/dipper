"""Impact Radius actions for one window of action dates (ADR 0058).

``windowed()`` is the source's public interface: its manifest, ``TABLES``,
and ``kit.windowed.load``. It imports no orchestrator.

``read`` is the whole source: dlt's REST client on the Impact v14
``Actions`` list of one advertiser account and program (Impact requires the
program), read twice a window: the actions whose action date,
``EventDate``, falls in ``[start, end)``, then those whose ``LockingDate``
does. Impact never deletes an action; it reverses or changes it until its
locking date, so the second read lands every action at its final state,
reversals included, without rereading old windows. dlt numbers pages from
one up to ``@numpages``, retries, and merges rows on the action ``Id``, so
an action read again lands once, at its latest state. Impact's date bounds
are inclusive; merge makes the shared instant harmless.
Only the fields below are kept; others (customer contact details and network
data) are dropped before normalization, and the load fails on any other
column (``kit.schema.DECLARED_ONLY``). An action without its ``Id`` fails
the read. All values stay source text.

``impact_radius.json`` holds the account SID, auth token and program.
"""

from collections.abc import Iterator, Mapping
from datetime import datetime
from urllib.parse import quote

import dlt
from dlt.extract.resource import DltResource
from dlt.extract.source import DltSource
from dlt.sources.helpers.rest_client.auth import HttpBasicAuth
from dlt.sources.helpers.rest_client.client import RESTClient
from dlt.sources.helpers.rest_client.paginators import PageNumberPaginator

from analytics_ingestion.impact_radius.source_declaration import (
    SETTINGS as IMPACT_RADIUS,
)
from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.parse import declared, json_object
from analytics_ingestion.kit.schema import DECLARED_ONLY, text_columns
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import Table, WindowedSource, utc_text

SOURCE = "impact_radius"
ACTIONS_TABLE = "actions"
API = "https://api.impact.com/Advertisers/"
API_VERSION = "14"
# Impact's default and largest documented page.
PAGE_SIZE = 20000
# The dates a window reads actions by: when they happened, and when they
# locked, after which Impact changes them no more.
FILTERS = ("ActionDate", "LockingDate")
# Impact's fields, named as the loaded table names them: ``CampaignId`` is
# ``campaign_id``.
FIELDS: dict[str, str] = {
    "id": "Impact action identity; merge key.",
    "campaign_id": "Impact program (campaign) identity.",
    "campaign_name": "Program name at extraction.",
    "ad_id": "Ad identity credited with the action.",
    "media_partner_id": "Media partner identity credited with the action.",
    "media_partner_name": "Media partner name at extraction.",
    "action_tracker_id": "Event type (action tracker) identity.",
    "action_tracker_name": "Event type name at extraction.",
    "event_date": "Action date: source event time text with its UTC offset.",
    "locking_date": "Time after which the action can no longer be modified.",
    "currency": "Currency of the amount and payout fields.",
    "client_cost": "Total cost to the advertiser, as source text.",
    "amount": "Sale amount, as source text.",
    "payout": "Partner payout, as source text.",
    "delta_amount": "Change to the sale amount after modification, as source text.",
    "delta_payout": "Change to the payout after modification, as source text.",
    "oid": "Advertiser order identity sent with the conversion.",
    "state": "Action state, such as PENDING, APPROVED or REVERSED.",
    "promo_code": "Promotion code sent with the conversion.",
    "referring_domain": "Referring domain recorded by Impact.",
    "referring_type": "Referral type recorded by Impact.",
    "customer_status": "New or returning customer, as sent by the advertiser.",
    "customer_country": "Customer country recorded by Impact.",
    "customer_region": "Customer region recorded by Impact.",
}
COLUMNS = text_columns(FIELDS, ("id",))
# The manifest: what this source can load, for any orchestrator.
TABLES = (
    Table(
        ACTIONS_TABLE,
        ("id",),
        window_field="event_date",
        description="Impact actions by action date, each at its latest state.",
    ),
)


def windowed() -> WindowedSource:
    """Impact Radius behind the ``kit.windowed`` interface."""
    return WindowedSource(SOURCE, TABLES, read)


def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
    """Every action whose action date, or locking date, falls in
    ``[start, end)``. Settings fail before any request."""
    settings = IMPACT_RADIUS.read(env)
    sid = text_value(settings, "account_sid")
    client = RESTClient(
        base_url=f"{API}{quote(sid, safe='')}/",
        auth=HttpBasicAuth(sid, text_value(settings, "auth_token")),
        headers={"Accept": "application/json", "IR-Version": API_VERSION},
        session=retrying_session(),
    )
    return impact_radius(client, text_value(settings, "campaign_id"), start, end)


@dlt.source(name=SOURCE)
def impact_radius(
    client: RESTClient, campaign: str, start: datetime, end: datetime
) -> DltResource:
    def actions() -> Iterator[list[dict[str, object]]]:
        for date in FILTERS:
            params = {
                "CampaignId": campaign,
                f"{date}Start": utc_text(start, "+00:00"),
                f"{date}End": utc_text(end, "+00:00"),
                "PageSize": PAGE_SIZE,
            }
            for page in client.paginate(
                "Actions",
                params=params,
                paginator=PageNumberPaginator(
                    base_page=1, page_param="Page", total_path="['@numpages']"
                ),
                data_selector="Actions",
            ):
                yield [keep(row) for row in list[object](page)]

    return dlt.resource(
        actions,
        name=ACTIONS_TABLE,
        primary_key="id",
        write_disposition="merge",
        columns=COLUMNS,
        schema_contract=DECLARED_ONLY,
    )


def keep(row: object) -> dict[str, object]:
    """The declared fields of one action. An action that is not an object,
    or has no ``Id``, fails the read."""
    action = json_object(row)
    if action is None:
        raise ValueError("Impact returned an action that is not an object")
    if action.get("Id") is None:
        raise ValueError("Impact returned an action without Id")
    return declared(action, FIELDS)
