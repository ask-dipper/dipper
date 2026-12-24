#!/usr/bin/env python3
"""Write a small table that no source loads to the lake of the scratch Dipper Connectors stack."""

from __future__ import annotations

from pathlib import Path

import duckdb

password = Path("/run/secrets/ducklake_catalog_password").read_text().strip()
with duckdb.connect() as lake:
    lake.execute(
        "attach 'ducklake:postgres:host=postgres dbname=ducklake user=ducklake "
        f"password={password}' as lake "
        "(data_path '/var/lib/analytics/lake', metadata_schema 'lake')"
    )
    lake.execute("create schema lake.raw_trim_fixture")
    lake.execute(
        "create table lake.raw_trim_fixture.current_snapshot as select unnest([71, 84]) as value"
    )
