"""Intersect store clock hours with UTC windows; never guess a fold."""

from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from analytics_ingestion.kit.settings_file import Value, text_value

HALF = timedelta(minutes=30)


def zone_for(name: str | None) -> ZoneInfo:
    if not name:
        raise ValueError("RetailNext active store missing time_zone")
    try:
        return ZoneInfo(name)
    except (ValueError, ZoneInfoNotFoundError):
        pass
    raise ValueError("RetailNext time_zone must be an IANA zone")


@dataclass(frozen=True)
class Hours:
    zone: ZoneInfo
    opening: str
    closing: str

    @classmethod
    def parse(cls, values: Mapping[str, Value]) -> "Hours":
        opening = text_value(values, "open_time")
        closing = text_value(values, "close_time")
        if opening >= closing:
            raise ValueError("RetailNext close_time must be later than open_time")
        return cls(zone_for(text_value(values, "time_zone")), opening, closing)

    def floor(self, instant: datetime) -> datetime:
        local = instant.astimezone(self.zone)
        return instant - timedelta(
            minutes=local.minute % 30,
            seconds=local.second,
            microseconds=local.microsecond,
        )

    def days(
        self, start: datetime, end: datetime
    ) -> Iterator[tuple[date, dict[str, datetime]]]:
        current = self.floor(start)
        if current < start:
            current += HALF
        slots: dict[str, datetime] = {}
        day = current.astimezone(self.zone).date()
        while current < end:
            local = current.astimezone(self.zone)
            if local.date() != day:
                if slots:
                    yield day, slots
                slots = {}
                day = local.date()
            clock = local.strftime("%H:%M")
            if self.opening <= clock < self.closing:
                if (
                    local.replace(fold=0).utcoffset()
                    != local.replace(fold=1).utcoffset()
                ):
                    raise ValueError(
                        "RetailNext time group is ambiguous at a clock change"
                    )
                if (current + HALF).astimezone(
                    self.zone
                ).utcoffset() != local.utcoffset():
                    raise ValueError("RetailNext interval crosses a clock change")
                slots[clock] = current
            current += HALF
        if slots:
            yield day, slots


def finishes(slots: dict[str, datetime]) -> dict[str, str]:
    # RetailNext labels midnight at the end of a date 24:00.
    def finish(clock: str) -> str:
        hour = int(clock[:2])
        return f"{hour:02}:30" if clock.endswith(":00") else f"{hour + 1:02}:00"

    return {clock: finish(clock) for clock in slots}
