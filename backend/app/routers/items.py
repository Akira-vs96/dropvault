from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlparse
import uuid
from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal, get_db
from app.core.deps import (
    ensure_can_access_item,
    get_current_user,
    get_global_storage_used_bytes,
    is_item_expired,
    purge_expired_items_bg,
    remove_item_with_storage,
    require_group_member,
    reveal_and_maybe_burn_item,
    serialize_items,
)
from app.core.rate_limit import rate_limit
from app.core.security import hash_password
from app.models.models import Group, GroupMember, Item, User
from app.schemas.schemas import (
    BulkDeleteRequest,
    DownloadUrlResponse,
    ItemCreateRequest,
    ItemResponse,
    ItemRevealResponse,
    ItemUpdateRequest,
    PresignUploadRequest,
    PresignUploadResponse,
    RevealRequest,
)
from app.services.opengraph import fetch_opengraph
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

router = APIRouter(prefix="/api", tags=["items"])
settings = get_settings()


def _validate_link_url(url: str) -> None:
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Link URL must start with http:// or https://")


async def _enrich_opengraph_bg(item_id: uuid.UUID, url: str) -> None:
    og = await fetch_opengraph(url)
    if not any([og.title, og.description, og.image, og.favicon]):
        return
    async with AsyncSessionLocal() as session:
        item = await session.get(Item, item_id)
        if not item:
            return
        item.og_title = og.title
        item.og_description = og.description
        item.og_image = og.image
        item.og_favicon = og.favicon
        if not item.title and og.title:
            item.title = og.title[:255]
        await session.commit()


@router.post(
    "/storage/presign-upload",
    response_model=PresignUploadResponse,
    dependencies=[Depends(rate_limit("presign_upload", limit=30, window_seconds=60))],
)
async def presign_upload(
    payload: PresignUploadRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.file_size > settings.MAX_FILE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds 100 MB limit")

    if current_user.storage_used_bytes + payload.file_size > current_user.storage_quota_bytes:
        raise HTTPException(status_code=413, detail="Personal storage quota exceeded")

    global_used = await get_global_storage_used_bytes(db)
    if global_used + payload.file_size > settings.GLOBAL_STORAGE_QUOTA_BYTES:
        raise HTTPException(status_code=507, detail="Cloud storage limit reached (2.5 GB)")

    if payload.group_id:
        await require_group_member(db, payload.group_id, current_user.id, min_roles=("owner", "editor"))
        prefix = f"groups/{payload.group_id}"
    else:
        prefix = f"users/{current_user.id}"

    file_key = build_file_key(prefix, payload.file_name)
    upload_url = create_presigned_upload_url(file_key, payload.file_mime, content_length=payload.file_size)
    return PresignUploadResponse(
        upload_url=upload_url,
        file_key=file_key,
        expires_in=settings.PRESIGNED_EXPIRE_SECONDS,
    )


@router.get("/items", response_model=list[ItemResponse])
async def list_items(
    background_tasks: BackgroundTasks,
    scope: Literal["personal", "group", "all"] = Query(default="personal"),
    group_id: uuid.UUID | None = Query(default=None),
    type: Literal["text", "link", "file"] | None = Query(default=None),
    media_kind: Literal["image", "video", "audio", "document", "protected"] | None = Query(default=None),
    author_id: uuid.UUID | None = Query(default=None),
    tag: str | None = Query(default=None),
    q: str | None = Query(default=None),
    pinned: bool | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    background_tasks.add_task(purge_expired_items_bg)
    now = datetime.now(timezone.utc)
    stmt = select(Item).where(or_(Item.expires_at.is_(None), Item.expires_at > now))

    if scope == "personal":
        stmt = stmt.where(Item.group_id.is_(None), Item.owner_id == current_user.id)
    elif scope == "group":
        if not group_id:
            raise HTTPException(status_code=400, detail="group_id is required when scope=group")
        await require_group_member(db, group_id, current_user.id)
        stmt = stmt.where(Item.group_id == group_id)
    else:
        member_groups = select(GroupMember.group_id).where(GroupMember.user_id == current_user.id)
        stmt = stmt.where(
            or_(
                (Item.group_id.is_(None)) & (Item.owner_id == current_user.id),
                Item.group_id.in_(member_groups),
            )
        )

    if type:
        stmt = stmt.where(Item.type == type)
    if author_id:
        stmt = stmt.where(Item.owner_id == author_id)
    if media_kind == "image":
        stmt = stmt.where(Item.type == "file", Item.file_mime.ilike("image/%"))
    elif media_kind == "video":
        stmt = stmt.where(Item.type == "file", Item.file_mime.ilike("video/%"))
    elif media_kind == "audio":
        stmt = stmt.where(Item.type == "file", Item.file_mime.ilike("audio/%"))
    elif media_kind == "document":
        stmt = stmt.where(
            Item.type == "file",
            or_(
                Item.file_mime.is_(None),
                ~(
                    Item.file_mime.ilike("image/%")
                    | Item.file_mime.ilike("video/%")
                    | Item.file_mime.ilike("audio/%")
                ),
            ),
        )
    elif media_kind == "protected":
        stmt = stmt.where(
            or_(
                Item.view_once.is_(True),
                Item.pin_hash.is_not(None),
                Item.max_views.is_not(None),
            )
        )
    if pinned is not None:
        stmt = stmt.where(Item.is_pinned == pinned)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        not_protected = (
            Item.view_once.is_(False) & Item.pin_hash.is_(None) & Item.max_views.is_(None)
        )
        stmt = stmt.where(
            or_(
                Item.title.ilike(pattern),
                Item.file_name.ilike(pattern),
                not_protected & Item.content.ilike(pattern),
                not_protected & Item.og_title.ilike(pattern),
                not_protected & Item.og_description.ilike(pattern),
            )
        )

    stmt = stmt.order_by(Item.is_pinned.desc(), Item.created_at.desc())
    tag_filter = tag.strip().lower() if tag and tag.strip() else None
    if not tag_filter:
        stmt = stmt.offset(offset).limit(limit)
        res = await db.execute(stmt)
        items = list(res.scalars().all())
    else:
        res = await db.execute(stmt)
        matched = [
            it for it in res.scalars().all() if any(t.lower() == tag_filter for t in (it.tags or []))
        ]
        items = matched[offset : offset + limit]

    return await serialize_items(db, items, current_user.id)


async def _publish_item_event(db: AsyncSession, item: Item, event_type: str, extra: dict | None = None) -> None:
    data = {"item_id": str(item.id), "group_id": str(item.group_id) if item.group_id else None, **(extra or {})}
    if item.group_id:
        realtime_hub.publish(f"group:{item.group_id}", event_type, data)
        grp = await db.get(Group, item.group_id)
        if grp and grp.visibility != "private":
            realtime_hub.publish(f"public:{grp.public_token}", event_type, data)
    elif item.owner_id:
        realtime_hub.publish(f"user:{item.owner_id}", event_type, data)


@router.post(
    "/items",
    response_model=ItemResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("items_create", limit=60, window_seconds=60))],
)
async def create_item(
    payload: ItemCreateRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group_obj: Group | None = None
    if payload.group_id:
        group_obj, _ = await require_group_member(db, payload.group_id, current_user.id, min_roles=("owner", "editor"))

    effective_file_size: int | None = payload.file_size
    if payload.type in ("text", "link") and not (payload.content and payload.content.strip()):
        raise HTTPException(status_code=400, detail="Content is required for text and link items")
    if payload.type == "link" and payload.content:
        _validate_link_url(payload.content)
    if payload.type == "file":
        if not payload.file_key:
            raise HTTPException(status_code=400, detail="file_key is required for file items")
        expected_prefix = f"groups/{payload.group_id}" if payload.group_id else f"users/{current_user.id}"
        if not validate_file_key(payload.file_key, expected_prefix):
            raise HTTPException(status_code=403, detail="Invalid file_key for target scope")
        if is_s3_configured():
            try:
                actual_size = await head_object_size_async(payload.file_key)
            except FileNotFoundError:
                raise HTTPException(status_code=400, detail="Uploaded file not found in storage")
            if actual_size is not None:
                effective_file_size = actual_size
        if effective_file_size and effective_file_size > settings.MAX_FILE_SIZE_BYTES:
            if is_s3_configured():
                await delete_object_async(payload.file_key)
            raise HTTPException(status_code=413, detail="File exceeds 100 MB limit")
        if (
            effective_file_size
            and current_user.storage_used_bytes + effective_file_size > current_user.storage_quota_bytes
        ):
            if is_s3_configured():
                await delete_object_async(payload.file_key)
            raise HTTPException(status_code=413, detail="Personal storage quota exceeded")
        if effective_file_size:
            global_used = await get_global_storage_used_bytes(db)
            if global_used + effective_file_size > settings.GLOBAL_STORAGE_QUOTA_BYTES:
                if is_s3_configured():
                    await delete_object_async(payload.file_key)
                raise HTTPException(status_code=507, detail="Cloud storage limit reached (2.5 GB)")

    clean_tags = list(dict.fromkeys(t.strip().lstrip("#") for t in payload.tags if t.strip()))[:20]
    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=payload.expires_in_minutes)
        if payload.expires_in_minutes
        else None
    )
    pin_hash = hash_password(payload.pin.strip()) if payload.pin and payload.pin.strip() else None
    max_views = 1 if payload.view_once else payload.max_views

    item = Item(
        owner_id=current_user.id,
        group_id=payload.group_id,
        type=payload.type,
        title=payload.title.strip() if payload.title else None,
        content=payload.content.strip() if payload.content else None,
        file_key=payload.file_key if payload.type == "file" else None,
        file_name=payload.file_name if payload.type == "file" else None,
        file_mime=payload.file_mime if payload.type == "file" else None,
        file_size=effective_file_size if payload.type == "file" else None,
        tags=clean_tags,
        is_pinned=payload.is_pinned,
        view_once=payload.view_once,
        view_once_duration_sec=payload.view_once_duration_sec if payload.view_once else None,
        view_once_after_audio=payload.view_once_after_audio if payload.view_once else False,
        pin_hash=pin_hash,
        max_views=max_views,
        expires_at=expires_at,
    )
    db.add(item)

    if payload.type == "file" and effective_file_size and effective_file_size > 0:
        current_user.storage_used_bytes += effective_file_size

    await db.commit()
    await db.refresh(item)

    if item.type == "link" and item.content:
        background_tasks.add_task(_enrich_opengraph_bg, item.id, item.content)

    author_display = current_user.display_name or current_user.username
    await _publish_item_event(
        db,
        item,
        "item_created",
        {"author_id": str(current_user.id), "author_name": author_display, "title": item.title or item.file_name or item.type},
    )

    if group_obj:
        preview_title = item.title or item.file_name or ("Ссылка" if item.type == "link" else "Новая заметка")
        background_tasks.add_task(
            send_group_push_notification,
            group_obj.id,
            group_obj.name,
            current_user.id,
            f"{author_display} добавил дроп",
            preview_title,
            f"/groups/{group_obj.id}",
        )

    serialized = await serialize_items(db, [item], current_user.id)
    return serialized[0]


@router.patch("/items/{item_id}", response_model=ItemResponse)
async def update_item(
    item_id: uuid.UUID,
    payload: ItemUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item or is_item_expired(item):
        raise HTTPException(status_code=404, detail="Item not found")

    role = await ensure_can_access_item(db, item, current_user)
    if role == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot edit items")

    if payload.title is not None:
        item.title = payload.title.strip() or None
    if payload.content is not None:
        cleaned_content = payload.content.strip()
        if item.type == "link":
            if not cleaned_content:
                raise HTTPException(status_code=400, detail="Link URL cannot be empty")
            _validate_link_url(cleaned_content)
        item.content = cleaned_content
    if payload.tags is not None:
        item.tags = list(dict.fromkeys(t.strip().lstrip("#") for t in payload.tags if t.strip()))[:20]
    if payload.is_pinned is not None:
        item.is_pinned = payload.is_pinned
    if payload.clear_expiration:
        item.expires_at = None
    elif payload.expires_in_minutes is not None:
        item.expires_at = datetime.now(timezone.utc) + timedelta(minutes=payload.expires_in_minutes)

    await db.commit()
    await db.refresh(item)
    await _publish_item_event(db, item, "item_updated")
    serialized = await serialize_items(db, [item], current_user.id)
    return serialized[0]


@router.post("/items/bulk-delete")
async def bulk_delete_items(
    payload: BulkDeleteRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Item).where(Item.id.in_(payload.item_ids)))
    items = list(res.scalars().all())
    if not items:
        return {"deleted": 0}

    group_ids = {it.group_id for it in items if it.group_id is not None}
    roles_by_group: dict[uuid.UUID, str] = {}
    groups_by_id: dict[uuid.UUID, Group] = {}
    if group_ids:
        gm_res = await db.execute(
            select(GroupMember.group_id, GroupMember.role).where(
                GroupMember.group_id.in_(group_ids),
                GroupMember.user_id == current_user.id,
            )
        )
        roles_by_group = dict(gm_res.all())
        g_res = await db.execute(select(Group).where(Group.id.in_(group_ids)))
        groups_by_id = {g.id: g for g in g_res.scalars().all()}

    deleted = 0
    reclaim_by_owner: dict[uuid.UUID, int] = {}
    file_keys_to_delete: list[str] = []
    events_to_emit: list[tuple[uuid.UUID | None, uuid.UUID | None, uuid.UUID]] = []

    for item in items:
        if item.group_id is None:
            if item.owner_id != current_user.id:
                continue
            role = "owner"
        else:
            role = roles_by_group.get(item.group_id, "")
            if not role:
                continue
            if item.owner_id == current_user.id and role == "viewer":
                role = "owner"
        if role == "viewer":
            continue

        if item.file_key:
            file_keys_to_delete.append(item.file_key)
            if item.file_size and item.owner_id:
                reclaim_by_owner[item.owner_id] = reclaim_by_owner.get(item.owner_id, 0) + item.file_size
        events_to_emit.append((item.group_id, item.owner_id, item.id))
        await db.delete(item)
        deleted += 1

    if reclaim_by_owner:
        owners_res = await db.execute(select(User).where(User.id.in_(reclaim_by_owner.keys())))
        for owner in owners_res.scalars().all():
            owner.storage_used_bytes = max(0, owner.storage_used_bytes - reclaim_by_owner[owner.id])

    await db.commit()

    for fk in file_keys_to_delete:
        background_tasks.add_task(delete_object_async, fk)

    for g_id, o_id, i_id in events_to_emit:
        if g_id:
            realtime_hub.publish(f"group:{g_id}", "item_deleted", {"item_id": str(i_id)})
            grp = groups_by_id.get(g_id)
            if grp and grp.visibility != "private":
                realtime_hub.publish(f"public:{grp.public_token}", "item_deleted", {"item_id": str(i_id)})
        elif o_id:
            realtime_hub.publish(f"user:{o_id}", "item_deleted", {"item_id": str(i_id)})
    return {"deleted": deleted}


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    role = await ensure_can_access_item(db, item, current_user)
    if role == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot delete items")

    g_id, o_id, i_id = item.group_id, item.owner_id, item.id
    await remove_item_with_storage(db, item)
    await db.commit()
    if g_id:
        realtime_hub.publish(f"group:{g_id}", "item_deleted", {"item_id": str(i_id)})
        grp = await db.get(Group, g_id)
        if grp and grp.visibility != "private":
            realtime_hub.publish(f"public:{grp.public_token}", "item_deleted", {"item_id": str(i_id)})
    elif o_id:
        realtime_hub.publish(f"user:{o_id}", "item_deleted", {"item_id": str(i_id)})


@router.get(
    "/items/{item_id}/download-url",
    response_model=DownloadUrlResponse,
    dependencies=[Depends(rate_limit("download_url", limit=120, window_seconds=60))],
)
async def get_download_url(
    item_id: uuid.UUID,
    inline: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item or is_item_expired(item):
        raise HTTPException(status_code=404, detail="Item not found")
    await ensure_can_access_item(db, item, current_user)
    if item.view_once or item.pin_hash or item.max_views is not None:
        raise HTTPException(status_code=403, detail="Protected items can only be opened via reveal")
    if item.type != "file" or not item.file_key:
        raise HTTPException(status_code=400, detail="Item is not a downloadable file")

    if not inline and item.group_id:
        grp = await db.get(Group, item.group_id)
        if grp and not grp.allow_download:
            raise HTTPException(status_code=403, detail="Downloading files from this group is disabled by the owner")

    url = create_presigned_download_url(item.file_key, item.file_name, inline=inline)
    return DownloadUrlResponse(download_url=url, expires_in=settings.PRESIGNED_EXPIRE_SECONDS)


@router.post("/items/{item_id}/reveal", response_model=ItemRevealResponse)
async def reveal_item(
    item_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    payload: RevealRequest | None = Body(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item or is_item_expired(item):
        raise HTTPException(status_code=404, detail="Item not found or already burned")
    await ensure_can_access_item(db, item, current_user)
    g_id, o_id, i_id = item.group_id, item.owner_id, item.id
    resp = await reveal_and_maybe_burn_item(
        db,
        item,
        background_tasks,
        pin=payload.pin if payload else None,
        current_user_id=current_user.id,
    )
    # Only personal items are globally deleted on reveal; group items are burned per-viewer only.
    if resp.burned and g_id is None and o_id:
        realtime_hub.publish(f"user:{o_id}", "item_deleted", {"item_id": str(i_id)})
    return resp
