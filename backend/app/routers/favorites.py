from datetime import datetime, timezone
import uuid
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.deps import (
    ensure_can_access_item,
    get_current_user,
    is_item_expired,
    purge_expired_items_bg,
    serialize_items,
)
from app.models.models import Favorite, GroupMember, Item, User
from app.schemas.schemas import ItemResponse

router = APIRouter(prefix="/api/favorites", tags=["favorites"])


@router.get("", response_model=list[ItemResponse])
async def list_favorites(
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    background_tasks.add_task(purge_expired_items_bg)
    now = datetime.now(timezone.utc)
    stmt = (
        select(Item)
        .join(Favorite, Favorite.item_id == Item.id)
        .where(
            Favorite.user_id == current_user.id,
            or_(Item.expires_at.is_(None), Item.expires_at > now),
        )
        .order_by(Favorite.created_at.desc())
    )
    res = await db.execute(stmt)
    items = list(res.scalars().all())
    if not items:
        return []

    group_ids = {it.group_id for it in items if it.group_id is not None}
    member_group_ids: set[uuid.UUID] = set()
    if group_ids:
        gm_res = await db.execute(
            select(GroupMember.group_id).where(
                GroupMember.user_id == current_user.id,
                GroupMember.group_id.in_(group_ids),
            )
        )
        member_group_ids = set(gm_res.scalars().all())

    accessible = [
        it
        for it in items
        if (it.group_id is None and it.owner_id == current_user.id)
        or (it.group_id is not None and it.group_id in member_group_ids)
    ]
    return await serialize_items(db, accessible, current_user.id)


@router.post("/{item_id}", status_code=status.HTTP_201_CREATED)
async def add_favorite(
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item or is_item_expired(item):
        raise HTTPException(status_code=404, detail="Item not found")
    await ensure_can_access_item(db, item, current_user)

    existing = await db.get(Favorite, {"user_id": current_user.id, "item_id": item_id})
    if not existing:
        db.add(Favorite(user_id=current_user.id, item_id=item_id))
        await db.commit()
    return {"status": "favorited", "item_id": str(item_id)}


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_favorite(
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    existing = await db.get(Favorite, {"user_id": current_user.id, "item_id": item_id})
    if existing:
        await db.delete(existing)
        await db.commit()
