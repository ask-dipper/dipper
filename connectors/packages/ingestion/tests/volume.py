"""Generated workloads shared by the opt-in comparison and the small regressions."""

from collections import Counter
from collections.abc import Iterable, Mapping
from typing import cast, override
from urllib.parse import parse_qs

from tests import klaviyo_fakes as k

SEED = 451
ACTIVITY = ["events", "event_attributions", "profiles"]
Sample = dict[str, object]
Row = tuple[object, ...]


def compare(found: Iterable[Row], expected: Iterable[Row]) -> None:
    left, right = Counter(found), Counter(expected)
    assert left == right, ((left - right).total(), (right - left).total())


class Pages(k.FakeKlaviyo):
    """Generate one page at a time. The transport never holds the whole fixture."""

    def __init__(self, count: int, step: str) -> None:
        super().__init__()
        self.count = count
        self.step = step

    @override
    def page(
        self, path: str, query_text: str
    ) -> tuple[Mapping[str, object], str | None]:
        query = parse_qs(query_text)
        if "filter" in query and path == "profiles":
            found, _ = super().page(path, query_text)
            profiles = cast(list[Sample], found["data"])
            for row in profiles:
                row["attributes"] = {"updated": "2025-01-01T00:00:00Z"}
            return found, None
        index = int(query.get("page[cursor]", ["0"])[0])
        listing = path == "profiles"
        assert listing or path == "events"
        size = 100 if listing else 1000
        start = index * size
        end = min(start + size, self.count)
        more = (
            f"https://a.klaviyo.com/api/{path}?page[cursor]={index + 1}"
            if end < self.count
            else None
        )
        if listing:
            if self.step == "truncated" and index == 1:
                return {"data": "truncated"}, None
            return {
                "data": [
                    k.record("profile", f"P{i}")
                    for i in range(start, end)
                    if self.step == "complete" or i % 7
                ]
            }, more
        if self.step == "seed":
            return {
                "data": [
                    k.event(f"E{i}", [], profile=f"P{i}") for i in range(start, end)
                ]
            }, more
        items: list[Sample] = []
        for i in range(start, end):
            row = k.event(
                f"E{i}",
                [f"A{i}"] if i == start else [],
                "PO1" if i == start else "open",
                f"P{i}",
            )
            attributes = cast(Sample, row["attributes"])
            attributes["event_properties"] = {
                "payload": "w" * 256,
                "value": amount(i, self.step),
            }
            items.append(row)
        return {
            "data": items,
            "included": [k.attribution(f"A{start}", f"E{start}")],
        }, more


def amount(i: int, step: str) -> str:
    return "9.25" if i == 0 and step in ("correct", "rebuild") else "8.75"
