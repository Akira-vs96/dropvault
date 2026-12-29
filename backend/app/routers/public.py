from datetime import datetime, timedelta, timezone
import uuid
from fastapi import APIRouter, BackgroundTasks, Body, Depends, Header, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import (
    get_global_storage_used_bytes,
    get_group_guest_storage_used_bytes,
    is_item_expired,
    purge_expired_items_bg,
    reveal_and_maybe_burn_item,
    serialize_items,
)
from app.core.rate_limit import rate_limit
from app.core.security import hash_password, verify_password
from app.models.models import Group, Item
from app.routers.items import _enrich_opengraph_bg, _validate_link_url
from app.schemas.schemas import (
    DownloadUrlResponse,
    GuestItemCreateRequest,
    GuestPresignUploadRequest,
    ItemResponse,
    ItemRevealResponse,
    PresignUploadResponse,
    PublicGroupResponse,
    RevealRequest,
)
from app.services.push import send_group_push_notification
from app.services.realtime import realtime_hub
from app.services.storage import (
    build_file_key,
    create_presigned_download_url,
    create_presigned_upload_url,
    delete_object_async,
    head_object_size_async,
    is_s3_configured,
    validate_file_key,
)

router = APIRouter(prefix="/api/public/groups", tags=["public-guest"])
settings = get_settings()


async def _get_public_group(db: AsyncSession, public_token: str) -> Group:
    res = await db.execute(select(Group).where(Group.public_token == public_token))
    group = res.scalar_one_or_none()
    if not group or group.visibility == "private":
        raise HTTPException(status_code=404, detail="Public group not found or access is private")
    return group


def check_group_pin(group: Group, pin: str | None) -> None:
    if not group.pin_hash:
        return
    if not pin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="PIN_REQUIRED")
    if not verify_password(pin, group.pin_hash):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INVALID_PIN")


@router.get(
    "/{public_token}",
    response_model=PublicGroupResponse,
    dependencies=[Depends(rate_limit("public_group", limit=60, window_seconds=60))],
)
async def get_public_group(
    public_token: str,
    background_tasks: BackgroundTasks,
    pin: str | None = Query(default=None),
    x_group_pin: str | None = Header(default=None),
    x_viewer_id: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    background_tasks.add_task(purge_expired_items_bg)
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin or pin)

    now = datetime.now(timezone.utc)
    res = await db.execute(
        select(Item)
        .where(
            Item.group_id == group.id,
            or_(Item.expires_at.is_(None), Item.expires_at > now),
        )
        .order_by(Item.is_pinned.desc(), Item.created_at.desc())
        .limit(100)
    )
    items = list(res.scalars().all())
    serialized = await serialize_items(db, items, current_user_id=None, guest_viewer_id=x_viewer_id)
    return PublicGroupResponse(
        id=group.id,
        name=group.name,
        description=group.description,
        visibility=group.visibility,
        allow_download=group.allow_download,
        has_pin=bool(group.pin_hash),
        public_token=group.public_token,
        items=serialized,
    )


@router.post(
    "/{public_token}/presign-upload",
    response_model=PresignUploadResponse,
    dependencies=[Depends(rate_limit("public_group_write", limit=15, window_seconds=60))],
)
async def guest_presign_upload(
    public_token: str,
    payload: GuestPresignUploadRequest,
    x_group_pin: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin)
    if group.visibility != "public_drop":
        raise HTTPException(status_code=403, detail="This shared group is view-only for guests")
    if payload.file_size > settings.GUEST_MAX_FILE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="Guest file exceeds 25 MB limit")

    guest_used = await get_group_guest_storage_used_bytes(db, group.id)
    if guest_used + payload.file_size > settings.GUEST_GROUP_STORAGE_QUOTA_BYTES:
        raise HTTPException(status_code=413, detail="Guest upload quota exceeded for this group (100 MB)")

    global_used = await get_global_storage_used_bytes(db)
    if global_used + payload.file_size > settings.GLOBAL_STORAGE_QUOTA_BYTES:
        raise HTTPException(status_code=507, detail="Cloud storage limit reached (2.5 GB)")

    file_key = build_file_key(f"groups/{group.id}/guest", payload.file_name)
    upload_url = create_presigned_upload_url(file_key, payload.file_mime, content_length=payload.file_size)
    return PresignUploadResponse(
        upload_url=upload_url,
        file_key=file_key,
        expires_in=settings.PRESIGNED_EXPIRE_SECONDS,
    )


@router.post(
    "/{public_token}/items",
    response_model=ItemResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("public_group_write", limit=60, window_seconds=60))],
)
async def guest_create_item(
    public_token: str,
    payload: GuestItemCreateRequest,
    background_tasks: BackgroundTasks,
    x_group_pin: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin)
    if group.visibility != "public_drop":
        raise HTTPException(status_code=403, detail="This shared group is view-only for guests")

    effective_file_size: int | None = payload.file_size
    if payload.type in ("text", "link") and not (payload.content and payload.content.strip()):
        raise HTTPException(status_code=400, detail="Content is required for text and link items")
    if payload.type == "link" and payload.content:
        _validate_link_url(payload.content)
    if payload.type == "file":
        if not payload.file_key:
            raise HTTPException(status_code=400, detail="file_key is required for file items")
        if not validate_file_key(payload.file_key, f"groups/{group.id}/guest"):
            raise HTTPException(status_code=403, detail="Invalid file_key for guest upload")
        if is_s3_configured():
            try:
                actual_size = await head_object_size_async(payload.file_key)
            except FileNotFoundError:
                raise HTTPException(status_code=400, detail="Uploaded file not found in storage")
            if actual_size is not None:
                effective_file_size = actual_size
        if effective_file_size and effective_file_size > settings.GUEST_MAX_FILE_SIZE_BYTES:
            if is_s3_configured():
                await delete_object_async(payload.file_key)
            raise HTTPException(status_code=413, detail="Guest file exceeds 25 MB limit")
        if effective_file_size:
            guest_used = await get_group_guest_storage_used_bytes(db, group.id)
            if guest_used + effective_file_size > settings.GUEST_GROUP_STORAGE_QUOTA_BYTES:
                if is_s3_configured():
                    await delete_object_async(payload.file_key)
                raise HTTPException(status_code=413, detail="Guest upload quota exceeded for this group (100 MB)")
            global_used = await get_global_storage_used_bytes(db)
            if global_used + effective_file_size > settings.GLOBAL_STORAGE_QUOTA_BYTES:
                if is_s3_configured():
                    await delete_object_async(payload.file_key)
                raise HTTPException(status_code=507, detail="Cloud storage limit reached (2.5 GB)")

    clean_tags = list(dict.fromkeys(t.strip().lstrip("#") for t in payload.tags if t.strip()))[:10]
    guest_name = (payload.guest_author_name or "Guest").strip()[:48] or "Guest"
    effective_expire_minutes = payload.expires_in_minutes or (
        settings.GUEST_DEFAULT_EXPIRE_MINUTES if payload.type == "file" else None
    )
    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=effective_expire_minutes)
        if effective_expire_minutes
        else None
    )
    pin_hash = hash_password(payload.pin.strip()) if payload.pin and payload.pin.strip() else None
    max_views = 1 if payload.view_once else payload.max_views

    item = Item(
        owner_id=None,
        guest_author_name=guest_name,
        group_id=group.id,
        type=payload.type,
        title=payload.title.strip() if payload.title else None,
        content=payload.content.strip() if payload.content else None,
        file_key=payload.file_key if payload.type == "file" else None,
        file_name=payload.file_name if payload.type == "file" else None,
        file_mime=payload.file_mime if payload.type == "file" else None,
        file_size=effective_file_size if payload.type == "file" else None,
        tags=clean_tags,
        is_pinned=False,
        view_once=payload.view_once,
        view_once_duration_sec=payload.view_once_duration_sec if payload.view_once else None,
        view_once_after_audio=payload.view_once_after_audio if payload.view_once else False,
        pin_hash=pin_hash,
        max_views=max_views,
        expires_at=expires_at,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)

    if item.type == "link" and item.content:
        background_tasks.add_task(_enrich_opengraph_bg, item.id, item.content)

    ev_data = {"item_id": str(item.id), "group_id": str(group.id), "author_name": guest_name, "title": item.title or item.file_name or item.type}
    realtime_hub.publish(f"group:{group.id}", "item_created", ev_data)
    realtime_hub.publish(f"public:{group.public_token}", "item_created", ev_data)

    preview_title = item.title or item.file_name or ("Ссылка" if item.type == "link" else "Заметка гостя")
    background_tasks.add_task(
        send_group_push_notification,
        group.id,
        group.name,
        None,
        f"Гость {guest_name} добавил дроп",
        preview_title,
        f"/groups/{group.id}",
    )

    serialized = await serialize_items(db, [item], current_user_id=None)
    return serialized[0]


@router.get(
    "/{public_token}/items/{item_id}/download-url",
    response_model=DownloadUrlResponse,
    dependencies=[Depends(rate_limit("public_download", limit=60, window_seconds=60))],
)
async def guest_download_url(
    public_token: str,
    item_id: uuid.UUID,
    inline: bool = Query(default=False),
    x_group_pin: str | None = Header(default=None),
    pin: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin or pin)
    item = await db.get(Item, item_id)
    if not item or item.group_id != group.id or is_item_expired(item):
        raise HTTPException(status_code=404, detail="Item not found in this group")
    if item.view_once or item.pin_hash or item.max_views is not None:
        raise HTTPException(status_code=403, detail="Protected items can only be opened via reveal")
    if not inline and not group.allow_download:
        raise HTTPException(status_code=403, detail="Downloading files from this group is disabled by the owner")
    if item.type != "file" or not item.file_key:
        raise HTTPException(status_code=400, detail="Item is not a downloadable file")

    url = create_presigned_download_url(item.file_key, item.file_name, inline=inline)
    return DownloadUrlResponse(download_url=url, expires_in=settings.PRESIGNED_EXPIRE_SECONDS)


@router.post(
    "/{public_token}/items/{item_id}/reveal",
    response_model=ItemRevealResponse,
    dependencies=[Depends(rate_limit("public_group_reveal", limit=60, window_seconds=60))],
)
async def guest_reveal_item(
    public_token: str,
    item_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    payload: RevealRequest | None = Body(default=None),
    x_group_pin: str | None = Header(default=None),
    x_viewer_id: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin)
    item = await db.get(Item, item_id)
    if not item or item.group_id != group.id or is_item_expired(item):
        raise HTTPException(status_code=404, detail="Item not found or already burned")
    resp = await reveal_and_maybe_burn_item(
        db,
        item,
        background_tasks,
        pin=payload.pin if payload else None,
        current_user_id=None,
        guest_viewer_id=x_viewer_id,
    )
    return resp
