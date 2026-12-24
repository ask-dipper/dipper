#!/usr/bin/env python3
"""Write the rehearsal mart from the pinned Dipper Connectors image and check reader access."""

from __future__ import annotations

import json
from pathlib import Path
from typing import TYPE_CHECKING

import boto3
import duckdb
from botocore.config import Config
from botocore.exceptions import ClientError

if TYPE_CHECKING:
    from botocore.client import BaseClient


def _settings(name: str) -> dict[str, str]:
    return json.loads(Path(f"/run/secrets/{name}.json").read_text())


def _client(name: str) -> BaseClient:
    settings = _settings(name)
    return boto3.client(
        "s3",
        endpoint_url=settings["endpoint_url"],
        region_name=settings["region"],
        aws_access_key_id=settings["access_key_id"],
        aws_secret_access_key=settings["secret_access_key"],
        config=Config(s3={"addressing_style": "path"}, retries={"total_max_attempts": 1}),
    )


def _verify_reader() -> None:
    writer, reader = _client("writer"), _client("reader")
    writer.create_bucket(Bucket="fixture")
    probe = {"Bucket": "fixture", "Key": "data/probe"}
    writer.put_object(**probe, Body=b"original")
    for operation in (
        lambda: reader.put_object(**probe, Body=b"changed"),
        lambda: reader.delete_object(**probe),
    ):
        try:
            operation()
        except ClientError as error:
            # rclone can report its read-only backend as an S3 internal error.
            if error.response["ResponseMetadata"]["HTTPStatusCode"] not in (403, 405, 500):
                message = "Unexpected reader permission response"
                raise RuntimeError(message) from None
        else:
            message = "The reader changed the fixture"
            raise RuntimeError(message)
    if reader.get_object(**probe)["Body"].read() != b"original":
        message = "The reader did not preserve the original object"
        raise RuntimeError(message)


def _write_mart() -> None:
    settings = _settings("writer")
    password = Path("/run/secrets/catalog-password").read_text().strip()
    with duckdb.connect() as lake:
        lake.execute(
            f"create secret (type s3, key_id '{settings['access_key_id']}', "
            f"secret '{settings['secret_access_key']}', region '{settings['region']}', "
            f"endpoint '{settings['endpoint_url'].removeprefix('http://')}', "
            "url_style 'path', use_ssl false)"
        )
        lake.execute(
            "attach 'ducklake:postgres:host=catalog dbname=ducklake user=ducklake "
            f"password={password}' as lake "
            "(data_path 's3://fixture/data/', metadata_schema 'lake')"
        )
        lake.execute("create schema lake.development_marts")
        lake.execute(
            "create table lake.development_marts.fct_trim_orders as "
            "select format('bucket-{:04d}', i) as order_id, date '2025-01-01' as order_date "
            "from range(3000) as made_up(i)"
        )


_verify_reader()
_write_mart()
objects = _client("reader").list_objects_v2(Bucket="fixture", Prefix="data/")
if not any(item["Key"].endswith(".parquet") for item in objects["Contents"]):
    message = "The writer did not produce a readable Parquet object"
    raise RuntimeError(message)
