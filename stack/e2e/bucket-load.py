#!/usr/bin/env python3
"""Write the rehearsal mart with the pinned Pipelines loader and check reader access."""

from __future__ import annotations

import json
from pathlib import Path
from typing import TYPE_CHECKING

import boto3
import dlt
from analytics_ingestion.kit.runtime import target
from botocore.config import Config
from botocore.exceptions import ClientError

if TYPE_CHECKING:
    from botocore.client import BaseClient


def _client(name: str) -> BaseClient:
    settings = json.loads(Path(f"/run/secrets/{name}.json").read_text())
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


_verify_reader()
lake = target(
    {
        "ANALYTICS_ENVIRONMENT": "development",
        "DUCKLAKE_CATALOG_HOST": "catalog",
        "DUCKLAKE_CATALOG_PORT": "5432",
        "DUCKLAKE_CATALOG_DATABASE": "ducklake",
        "DUCKLAKE_CATALOG_USER": "ducklake",
        "DUCKLAKE_CATALOG_PASSWORD_PATH": "/run/secrets/catalog-password",
        "DUCKLAKE_DATA_PATH": "s3://fixture/data/",
        "DUCKLAKE_S3_SETTINGS_PATH": "/run/secrets/writer.json",
    },
    "bucket_fixture",
)
load = lake.pipeline("bucket_fixture", "development_marts")
rows = ({"order_id": f"bucket-{i:04d}", "order_date": "2025-01-01"} for i in range(3000))
load.run(dlt.resource(rows, name="fct_trim_orders")).raise_on_failed_jobs()
objects = _client("reader").list_objects_v2(Bucket="fixture", Prefix="data/")
if not any(item["Key"].endswith(".parquet") for item in objects["Contents"]):
    message = "The loader did not produce a readable Parquet object"
    raise RuntimeError(message)
