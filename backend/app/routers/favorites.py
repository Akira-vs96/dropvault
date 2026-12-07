import uuid
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.deps import ensure_can_access_item, get_current_user, purge_expired_items, serialize_items
from app.models.models import Favorite, Item, User
from app.schemas.schemas import ItemResponse

router = APIRouter(prefix="/api/favorites", tags=["favorites"])


@router.get("", response_model=list[ItemResponse])
async def list_favorites(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await purge_expired_items(db)
    stmt = (
        select(Item)
        .join(Favorite, Favorite.item_id == Item.id)
        .where(Favorite.user_id == current_user.id)
        .order_by(Favorite.created_at.desc())
    )
    res = await db.execute(stmt)
    items = list(res.scalars().all())
    # Filter only items the user still has access to (e.g. if removed from a group)
    accessible: list[Item] = []
    for it in items:
        try:
            await ensure_can_access_item(db, it, current_user)
            accessible.append(it)
        except HTTPException:
            continue
    return await serialize_items(db, accessible, current_user.id)


@router.post("/{item_id}", status_code=status.HTTP_201_CREATED)
async def add_favorite(
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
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
