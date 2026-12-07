from datetime import datetime, timedelta, timezone
from typing import Literal
import uuid
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal, get_db
from app.core.deps import (
    ensure_can_access_item,
    get_current_user,
    purge_expired_items,
    remove_item_with_storage,
    require_group_member,
    reveal_and_maybe_burn_item,
    serialize_items,
)
from app.models.models import GroupMember, Item, User
from app.schemas.schemas import (
    BulkDeleteRequest,
    DownloadUrlResponse,
    ItemCreateRequest,
    ItemResponse,
    ItemRevealResponse,
    ItemUpdateRequest,
    PresignUploadRequest,
    PresignUploadResponse,
)
from app.services.opengraph import fetch_opengraph
from app.services.storage import (
    build_file_key,
    create_presigned_download_url,
    create_presigned_upload_url,
)

router = APIRouter(prefix="/api", tags=["items"])
settings = get_settings()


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


@router.post("/storage/presign-upload", response_model=PresignUploadResponse)
async def presign_upload(
    payload: PresignUploadRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.file_size > settings.MAX_FILE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds 100 MB limit")

    if current_user.storage_used_bytes + payload.file_size > current_user.storage_quota_bytes:
        raise HTTPException(status_code=413, detail="Personal storage quota exceeded")

    if payload.group_id:
        await require_group_member(db, payload.group_id, current_user.id, min_roles=("owner", "editor"))
        prefix = f"groups/{payload.group_id}"
    else:
        prefix = f"users/{current_user.id}"

    file_key = build_file_key(prefix, payload.file_name)
    upload_url = create_presigned_upload_url(file_key, payload.file_mime)
    return PresignUploadResponse(
        upload_url=upload_url,
        file_key=file_key,
        expires_in=settings.PRESIGNED_EXPIRE_SECONDS,
    )


@router.get("/items", response_model=list[ItemResponse])
async def list_items(
    scope: Literal["personal", "group", "all"] = Query(default="personal"),
    group_id: uuid.UUID | None = Query(default=None),
    type: Literal["text", "link", "file"] | None = Query(default=None),
    tag: str | None = Query(default=None),
    q: str | None = Query(default=None),
    pinned: bool | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await purge_expired_items(db)
    stmt = select(Item)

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
    if pinned is not None:
        stmt = stmt.where(Item.is_pinned == pinned)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Item.title.ilike(pattern),
                Item.content.ilike(pattern),
                Item.og_title.ilike(pattern),
                Item.og_description.ilike(pattern),
                Item.file_name.ilike(pattern),
            )
        )

    stmt = stmt.order_by(Item.is_pinned.desc(), Item.created_at.desc()).offset(offset).limit(limit)
    res = await db.execute(stmt)
    items = list(res.scalars().all())

    if tag and tag.strip():
        t_low = tag.strip().lower()
        items = [it for it in items if any(t.lower() == t_low for t in (it.tags or []))]

    return await serialize_items(db, items, current_user.id)


@router.post("/items", response_model=ItemResponse, status_code=status.HTTP_201_CREATED)
async def create_item(
    payload: ItemCreateRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.group_id:
        await require_group_member(db, payload.group_id, current_user.id, min_roles=("owner", "editor"))

    if payload.type in ("text", "link") and not (payload.content and payload.content.strip()):
        raise HTTPException(status_code=400, detail="Content is required for text and link items")
    if payload.type == "file" and not payload.file_key:
        raise HTTPException(status_code=400, detail="file_key is required for file items")

    clean_tags = list(dict.fromkeys(t.strip().lstrip("#") for t in payload.tags if t.strip()))[:20]
    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=payload.expires_in_minutes)
        if payload.expires_in_minutes
        else None
    )

    item = Item(
        owner_id=current_user.id,
        group_id=payload.group_id,
        type=payload.type,
        title=payload.title.strip() if payload.title else None,
        content=payload.content.strip() if payload.content else None,
        file_key=payload.file_key,
        file_name=payload.file_name,
        file_mime=payload.file_mime,
        file_size=payload.file_size,
        tags=clean_tags,
        is_pinned=payload.is_pinned,
        view_once=payload.view_once,
        expires_at=expires_at,
    )
    db.add(item)

    if payload.type == "file" and payload.file_size and payload.file_size > 0:
        current_user.storage_used_bytes += payload.file_size

    await db.commit()
    await db.refresh(item)

    if item.type == "link" and item.content:
        background_tasks.add_task(_enrich_opengraph_bg, item.id, item.content)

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
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    role = await ensure_can_access_item(db, item, current_user)
    if role == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot edit items")

    if payload.title is not None:
        item.title = payload.title.strip() or None
    if payload.content is not None:
        item.content = payload.content.strip()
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
    serialized = await serialize_items(db, [item], current_user.id)
    return serialized[0]


@router.post("/items/bulk-delete")
async def bulk_delete_items(
    payload: BulkDeleteRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Item).where(Item.id.in_(payload.item_ids)))
    items = list(res.scalars().all())
    deleted = 0
    for item in items:
        try:
            role = await ensure_can_access_item(db, item, current_user)
            if role == "viewer":
                continue
            await remove_item_with_storage(db, item)
            deleted += 1
        except HTTPException:
            continue
    await db.commit()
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

    await remove_item_with_storage(db, item)
    await db.commit()


@router.get("/items/{item_id}/download-url", response_model=DownloadUrlResponse)
async def get_download_url(
    item_id: uuid.UUID,
    inline: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    await ensure_can_access_item(db, item, current_user)
    if item.view_once:
        raise HTTPException(status_code=403, detail="View-once items can only be opened via reveal")
    if item.type != "file" or not item.file_key:
        raise HTTPException(status_code=400, detail="Item is not a downloadable file")

    url = create_presigned_download_url(item.file_key, item.file_name, inline=inline)
    return DownloadUrlResponse(download_url=url, expires_in=settings.PRESIGNED_EXPIRE_SECONDS)


@router.post("/items/{item_id}/reveal", response_model=ItemRevealResponse)
async def reveal_item(
    item_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found or already burned")
    await ensure_can_access_item(db, item, current_user)
    return await reveal_and_maybe_burn_item(db, item, background_tasks)
