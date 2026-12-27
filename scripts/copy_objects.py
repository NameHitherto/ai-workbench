"""Run via uv run --with boto3 --with python-dotenv scripts/copy_objects.py."""

from hashlib import sha256
from pathlib import Path

import boto3
from botocore.config import Config
from dotenv import dotenv_values

settings = dotenv_values(Path(__file__).resolve().parents[1] / ".env")


def client(port):
    return boto3.client(
        "s3",
        endpoint_url=f"http://127.0.0.1:{port}",
        aws_access_key_id=settings["RUSTFS_ACCESS_KEY"],
        aws_secret_access_key=settings["RUSTFS_SECRET_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def keys(api, bucket):
    pages = api.get_paginator("list_objects_v2").paginate(Bucket=bucket)
    return {item["Key"] for page in pages for item in page.get("Contents", [])}


def digest(obj):
    h = sha256()
    for chunk in obj["Body"].iter_chunks(1024 * 1024):
        h.update(chunk)
    return h.digest(), obj["Metadata"], obj["ContentType"]


def main():
    source, target = client(19000), client(9000)
    old, new = "ai-workbench", "interview-guide"
    if new not in {b["Name"] for b in target.list_buckets()["Buckets"]}:
        target.create_bucket(Bucket=new)
    originals = keys(source, old)
    existing = keys(target, new)
    for key in sorted(originals):
        if key not in existing:
            obj = source.get_object(Bucket=old, Key=key)
            attrs = {
                k: obj[k]
                for k in (
                    "ContentType",
                    "Metadata",
                    "ContentDisposition",
                    "ContentEncoding",
                    "CacheControl",
                )
                if k in obj
            }
            target.upload_fileobj(obj["Body"], new, key, ExtraArgs=attrs)
        if digest(source.get_object(Bucket=old, Key=key)) != digest(
            target.get_object(Bucket=new, Key=key)
        ):
            raise ValueError(f"Object mismatch: {key}")
    if keys(target, new) != originals:
        raise ValueError("Object key mismatch")
    print(f"Verified {len(originals)} objects")


if __name__ == "__main__":
    main()
