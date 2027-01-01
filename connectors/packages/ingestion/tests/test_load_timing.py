"""A single load attempt owns all phase times, even with multiple tables."""

import json
import logging
from collections.abc import Iterator, Mapping
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import cast

import dlt
import pytest
from dlt.extract.source import DltSource
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit import progress
from analytics_ingestion.kit.windowed import load
from tests.test_windowed import END, START, fake_source, local


def reports(caplog: pytest.LogCaptureFixture) -> list[dict[str, object]]:
    return [
        cast(dict[str, object], json.loads(line.removeprefix("Load timing: ")))
        for line in caplog.messages
        if line.startswith("Load timing: ")
    ]


def test_a_partial_read_fails_without_logging_its_payload(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger=progress.LOG.name)
    error = "https://example.invalid/?token=personal"

    def records() -> Iterator[dict[str, str]]:
        yield {"id": "private-row"}
        raise ValueError(error)

    def broken(_env: Mapping[str, str], _start: datetime, _end: datetime) -> DltSource:
        return DltSource.from_data(
            dlt.Schema("fake"), "fake", [dlt.resource(records(), name="lists")]
        )

    with pytest.raises(PipelineStepFailed, match="personal"):
        _ = load(
            replace(fake_source(), read=broken),
            local(tmp_path),
            (START, END),
            ["lists"],
        )
    [report] = reports(caplog)
    assert report["failed_phase"] == "extract"
    assert report["load_ms"] is report["normalize_ms"] is None
    assert "private-row" not in caplog.text
    assert "personal" not in caplog.text


def test_failure_before_opening_the_source(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger=progress.LOG.name)
    with pytest.raises(ValueError, match="empty"):
        _ = load(fake_source(), local(tmp_path), (END, START))
    [report] = reports(caplog)
    assert report["failed_phase"] == "prepare"
    assert report["extract_ms"] is None
