"""Single-store, single-date queries: no nested group joins or implicit paging."""

import json
from collections.abc import Generator, Mapping
from contextlib import contextmanager
from datetime import date, timedelta
from typing import Literal
from uuid import UUID

from dlt.sources.helpers.requests import Client, Session
from pydantic import BaseModel, Field, StrictBool, StrictInt, ValidationError
from requests import RequestException

from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.settings_file import Value, text_value

METRICS = ("traffic_in", "traffic_out")


class Store(BaseModel):
    location_type: Literal["store"]
    archive_date: date | None
    uuid: UUID
    name: str
    store_id: str | None = None
    time_zone: str | None = None
    first_traffic_date: date | None = None


class Locations(BaseModel):
    nodes: list[list[Store]]
    ok: StrictBool = True


class Group(BaseModel):
    type: Literal["time"]
    start: str
    finish: str


class Point(BaseModel):
    group: Group
    value: StrictInt | None = Field(ge=0, le=2**63 - 1)
    validity: Literal["complete", "incomplete", "imputed"]


class Metric(BaseModel):
    name: Literal["traffic_in", "traffic_out"]
    ok: StrictBool
    data: list[Point]


class Traffic(BaseModel):
    ok: StrictBool
    metrics: list[Metric]


@contextmanager
def connection(values: Mapping[str, Value]) -> Generator[Session]:
    client = Client(
        raise_for_status=False,
        request_max_attempts=3,
        request_timeout=30,
        respect_retry_after_header=False,
        request_backoff_factor=5,
    )
    with retrying_session(client) as session:
        session.auth = (
            text_value(values, "access_key"),
            text_value(values, "secret_key"),
        )
        yield session


def post[T: BaseModel](
    session: Session,
    subscription: str,
    path: str,
    query: tuple[dict[str, object], type[T]],
) -> T:
    body, model = query
    url = f"https://{subscription}.api.retailnext.net/v2/{path}"
    try:
        response = session.post(
            url,
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
            allow_redirects=False,
        )
    except (RequestException, ValueError, OSError):
        # Raise outside the handler: even a suppressed context can carry the URL.
        response = None
    if response is None:
        raise RuntimeError(f"RetailNext {path} request failed")
    if response.status_code != 200:
        raise RuntimeError(f"RetailNext {path} HTTP {response.status_code}")
    try:
        return model.model_validate_json(response.content, strict=True)
    except ValidationError:
        pass
    raise ValueError(f"Invalid RetailNext {path} response")


def stores(session: Session, subscription: str, zone: str) -> list[Store]:
    body: dict[str, object] = {
        "extra_fields": [
            "store.store_id",
            "store.time_zone",
            "store.first_traffic_date",
        ],
        "where": {"and": [{"location_types": ["store"]}]},
    }
    locations = post(session, subscription, "location", (body, Locations))
    if sum(map(len, locations.nodes)) >= 10_000:
        raise ValueError("RetailNext location limit reached; narrow token scope")
    active = [s for group in locations.nodes for s in group if s.archive_date is None]
    if not locations.ok or not active or len({s.uuid for s in active}) != len(active):
        raise ValueError(
            "RetailNext location: expected a nonempty list of distinct active stores"
        )
    if any(s.time_zone != zone for s in active):
        raise ValueError("RetailNext time_zone must match every active store")
    return active


def absolute(day: date) -> dict[str, dict[str, int]]:
    """Use calendar components, not a UTC midnight in another local day."""
    return {"absolute": {"year": day.year, "month": day.month, "day": day.day}}


def traffic(
    session: Session,
    subscription: str,
    store: Store,
    window: tuple[date, dict[str, str]],
) -> Traffic:
    day, intervals = window
    body: dict[str, object] = {
        "locations": [str(store.uuid)],
        "metrics": METRICS,
        "time_zone": store.time_zone,
        "date_ranges": [
            {
                "from": absolute(day),
                "to": absolute(day + timedelta(days=1)),
            }
        ],
        "time_ranges": [
            {
                "from": next(iter(intervals)),
                "until": intervals[next(reversed(intervals))],
            }
        ],
        "group_bys": [{"group": "time", "unit": "minutes", "value": 30}],
    }
    report = post(session, subscription, "datamine", (body, Traffic))
    if not report.ok or not all(metric.ok for metric in report.metrics):
        raise ValueError("RetailNext datamine failed to serve traffic")
    return report
