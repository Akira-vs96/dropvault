import asyncio
from functools import lru_cache
import logging
import re
import uuid
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

_SAFE_NAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def sanitize_filename(name: str) -> str:
    cleaned = _SAFE_NAME_RE.sub("_", name.strip())
    return cleaned[:120] or "file"


def build_file_key(scope_prefix: str, file_name: str) -> str:
    safe = sanitize_filename(file_name)
    return f"{scope_prefix}/{uuid.uuid4().hex}_{safe}"


def validate_file_key(file_key: str, expected_prefix: str) -> bool:
    """Validate that a client-submitted file_key stays strictly within expected_prefix."""
    if not file_key or len(file_key) > 512:
        return False
    if "\\" in file_key or ".." in file_key.split("/") or any(ord(ch) < 32 for ch in file_key):
        return False
    prefix = expected_prefix if expected_prefix.endswith("/") else f"{expected_prefix}/"
    if not file_key.startswith(prefix):
        return False
    remainder = file_key[len(prefix) :]
    return bool(remainder) and not remainder.startswith("/")


@lru_cache(maxsize=1)
def _build_s3_client(endpoint_url: str, access_key: str, secret_key: str, region: str):
    return boto3.client(
        "s3",
        endpoint_url=endpoint_url,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name=region,
        config=Config(signature_version="s3v4"),
    )


def _get_s3_client():
    s = get_settings()
    if not (s.S3_ENDPOINT_URL and s.S3_ACCESS_KEY_ID and s.S3_SECRET_ACCESS_KEY):
        return None
    return _build_s3_client(s.S3_ENDPOINT_URL, s.S3_ACCESS_KEY_ID, s.S3_SECRET_ACCESS_KEY, s.S3_REGION)


def is_s3_configured() -> bool:
    s = get_settings()
    if s.ENVIRONMENT.lower() == "test":
        return False
    return _get_s3_client() is not None


def create_presigned_upload_url(
    file_key: str,
    content_type: str,
    content_length: int | None = None,
) -> str:
    client = _get_s3_client()
    if client is None:
        # Local/test fallback URL when R2 credentials are not yet configured
        return f"https://storage.local.dropvault/presigned-put/{file_key}"
    params: dict = {
        "Bucket": settings.S3_BUCKET_NAME,
        "Key": file_key,
        "ContentType": content_type,
    }
    if content_length is not None and content_length > 0:
        params["ContentLength"] = int(content_length)
    return client.generate_presigned_url(
        "put_object",
        Params=params,
        ExpiresIn=settings.PRESIGNED_EXPIRE_SECONDS,
    )


def create_presigned_download_url(
    file_key: str,
    file_name: str | None = None,
    inline: bool = False,
    expires_in: int | None = None,
) -> str:
    client = _get_s3_client()
    if client is None:
        return f"https://storage.local.dropvault/presigned-get/{file_key}"
    params: dict = {
        "Bucket": settings.S3_BUCKET_NAME,
        "Key": file_key,
    }
    if inline:
        params["ResponseContentDisposition"] = "inline"
    elif file_name:
        safe = sanitize_filename(file_name)
        params["ResponseContentDisposition"] = f'attachment; filename="{safe}"'
    return client.generate_presigned_url(
        "get_object",
        Params=params,
        ExpiresIn=expires_in or settings.PRESIGNED_EXPIRE_SECONDS,
    )


def delete_object(file_key: str) -> None:
    client = _get_s3_client()
    if client is None or not file_key:
        return
    try:
        client.delete_object(Bucket=settings.S3_BUCKET_NAME, Key=file_key)
    except Exception:
        logger.warning("Failed to delete S3 object %s", file_key, exc_info=True)


async def delete_object_async(file_key: str) -> None:
    if not file_key:
        return
    await asyncio.to_thread(delete_object, file_key)


def head_object_size(file_key: str) -> int | None:
    """Return actual stored object size in bytes via S3 HEAD, or None when S3 is unconfigured."""
    client = _get_s3_client()
    if client is None or not file_key:
        return None
    try:
        resp = client.head_object(Bucket=settings.S3_BUCKET_NAME, Key=file_key)
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if code in ("404", "NoSuchKey", "NotFound"):
            raise FileNotFoundError(f"Object not found: {file_key}") from exc
        raise
    return int(resp["ContentLength"])


async def head_object_size_async(file_key: str) -> int | None:
    if not file_key:
        return None
    return await asyncio.to_thread(head_object_size, file_key)
