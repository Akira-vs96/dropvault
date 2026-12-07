import re
import uuid
import boto3
from botocore.config import Config
from app.core.config import get_settings

settings = get_settings()

_SAFE_NAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def sanitize_filename(name: str) -> str:
    cleaned = _SAFE_NAME_RE.sub("_", name.strip())
    return cleaned[:120] or "file"


def build_file_key(scope_prefix: str, file_name: str) -> str:
    safe = sanitize_filename(file_name)
    return f"{scope_prefix}/{uuid.uuid4().hex}_{safe}"


def _get_s3_client():
    if not (settings.S3_ENDPOINT_URL and settings.S3_ACCESS_KEY_ID and settings.S3_SECRET_ACCESS_KEY):
        return None
    return boto3.client(
        "s3",
        endpoint_url=settings.S3_ENDPOINT_URL,
        aws_access_key_id=settings.S3_ACCESS_KEY_ID,
        aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
        region_name=settings.S3_REGION,
        config=Config(signature_version="s3v4"),
    )


def create_presigned_upload_url(file_key: str, content_type: str) -> str:
    client = _get_s3_client()
    if client is None:
        # Local/test fallback URL when R2 credentials are not yet configured
        return f"https://storage.local.dropvault/presigned-put/{file_key}"
    return client.generate_presigned_url(
        "put_object",
        Params={
            "Bucket": settings.S3_BUCKET_NAME,
            "Key": file_key,
            "ContentType": content_type,
        },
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
        pass
