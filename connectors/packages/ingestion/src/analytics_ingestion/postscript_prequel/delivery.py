"""Read only the objects committed by manifests in one delivery window."""

import json
import re
from collections.abc import Iterator
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from analytics_ingestion.kit.gcs import Bucket, Object
from analytics_ingestion.postscript_prequel.errors import Invalid, reason
from analytics_ingestion.postscript_prequel.models import Model
from analytics_ingestion.postscript_prequel.rows import rows


class _Part(BaseModel):
    data_file_key: str


class _Manifest(BaseModel):
    model_name: str
    file_format: Literal["PARQUET"]
    end_time: str
    files: list[_Part] = Field(min_length=1)


def _unique(items: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(items)
    if len(result) != len(items):
        raise Invalid("Duplicate manifest key")
    return result


def _manifest(bucket: Bucket, obj: Object, model: str) -> _Manifest:
    if obj.size > 8 * 1024 * 1024:
        raise Invalid("Oversize manifest")
    with bucket.download(obj) as file:
        record = _Manifest.model_validate(
            json.load(file, object_pairs_hook=_unique), strict=True
        )
    end = datetime.fromisoformat(record.end_time)
    if record.model_name != model or end.tzinfo is None:
        raise Invalid("Invalid manifest identity or end time")
    return record


def _data(bucket: Bucket, key: str, root: str) -> Object:
    relative = key.removeprefix(root)
    if not key.startswith(root) or not re.fullmatch(
        r"(?:[A-Za-z0-9_-][A-Za-z0-9._=+-]*/)*[A-Za-z0-9_-][A-Za-z0-9._=+-]*\.parquet",
        relative,
    ):
        raise Invalid("Invalid data path")
    if relative.startswith("_manifests/"):
        raise Invalid("Reserved manifest directory")
    matches = [item for item in bucket.list(key) if item.name == key]
    if len(matches) != 1 or not matches[0].size:
        raise Invalid("Missing data object")
    return matches[0]


@dataclass(frozen=True)
class Export:
    bucket: Bucket
    root: str
    private: bool

    def _parts(self, model: str, day: date) -> Iterator[Object]:
        prefix = f"{self.root}_manifests/{model}/dt={day}/"
        found = False
        for obj in self.bucket.list(prefix):
            if not re.fullmatch(
                r"[A-Za-z0-9_-][A-Za-z0-9._=+-]*\.json", obj.name.removeprefix(prefix)
            ):
                raise Invalid("Unexpected manifest entry")
            found = True
            record = _manifest(self.bucket, obj, model)
            for part in record.files:
                yield _data(self.bucket, part.data_file_key, self.root)
        if not found and day < datetime.now(UTC).date():
            raise Invalid("Missing delivery")

    def _read(self, model: Model, day: date) -> Iterator[dict[str, object]]:
        seen: set[str] = set()
        for obj in self._parts(model.name, day):
            if obj.name in seen:
                raise Invalid("Repeated export part")
            seen.add(obj.name)
            with self.bucket.download(obj) as file:
                for row in rows(file, model, self.private):
                    yield {**row, "delivery_day": day}

    def read(
        self, model: Model, days: tuple[date, date]
    ) -> Iterator[dict[str, object]]:
        day, last = days
        while day <= last:
            detail = reason(None)
            with suppress(Exception):
                try:
                    yield from self._read(model, day)
                except (Invalid, RuntimeError) as error:
                    detail = reason(error)
                else:
                    day += timedelta(days=1)
                    continue
            # Never chain private parser or transport errors.
            raise RuntimeError(
                f"Postscript {model.name} delivery missing or invalid "
                f"on {day} UTC: {detail}"
            )
