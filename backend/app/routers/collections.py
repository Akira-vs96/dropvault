import uuid
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.deps import (
    ensure_can_access_item,
    get_current_user,
    purge_expired_items,
    serialize_items,
)
from app.models.models import Collection, CollectionItem, Group, Item, User
from app.schemas.schemas import (
    CollectionCreateRequest,
    CollectionResponse,
    CollectionUpdateRequest,
    ItemResponse,
)

router = APIRouter(prefix="/api/collections", tags=["collections"])


async def _serialize_collection(db: AsyncSession, coll: Collection) -> CollectionResponse:
    cnt = (
        await db.execute(select(func.count(CollectionItem.item_id)).where(CollectionItem.collection_id == coll.id))
    ).scalar_one()
    return CollectionResponse(
        id=coll.id,
        name=coll.name,
        color=coll.color,
        item_count=cnt,
        created_at=coll.created_at,
    )


async def _get_owned_collection(db: AsyncSession, collection_id: uuid.UUID, user_id: uuid.UUID) -> Collection:
    coll = await db.get(Collection, collection_id)
    if not coll or coll.owner_id != user_id:
        raise HTTPException(status_code=404, detail="Collection not found")
    return coll


@router.get("", response_model=list[CollectionResponse])
async def list_collections(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(Collection).where(Collection.owner_id == current_user.id).order_by(Collection.created_at.asc())
    )
    return [await _serialize_collection(db, c) for c in res.scalars().all()]


@router.post("", response_model=CollectionResponse, status_code=status.HTTP_201_CREATED)
async def create_collection(
    payload: CollectionCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    coll = Collection(
        owner_id=current_user.id,
        name=payload.name.strip(),
        color=payload.color.strip() or "#6366F1",
    )
    db.add(coll)
    await db.commit()
    await db.refresh(coll)
    return await _serialize_collection(db, coll)


@router.patch("/{collection_id}", response_model=CollectionResponse)
async def update_collection(
    collection_id: uuid.UUID,
    payload: CollectionUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    coll = await _get_owned_collection(db, collection_id, current_user.id)
    if payload.name is not None:
        coll.name = payload.name.strip()
    if payload.color is not None:
        coll.color = payload.color.strip() or coll.color
    await db.commit()
    await db.refresh(coll)
    return await _serialize_collection(db, coll)


@router.delete("/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_collection(
    collection_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    coll = await _get_owned_collection(db, collection_id, current_user.id)
    await db.delete(coll)
    await db.commit()


@router.get("/{collection_id}/items", response_model=list[ItemResponse])
async def list_collection_items(
    collection_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await purge_expired_items(db)
    coll = await _get_owned_collection(db, collection_id, current_user.id)
    stmt = (
        select(Item)
        .join(CollectionItem, CollectionItem.item_id == Item.id)
        .where(CollectionItem.collection_id == coll.id)
        .order_by(CollectionItem.added_at.desc())
    )
    res = await db.execute(stmt)
    accessible: list[Item] = []
    for it in res.scalars().all():
        try:
            await ensure_can_access_item(db, it, current_user)
            if it.view_once or it.pin_hash or it.max_views is not None:
                continue
            if it.group_id is not None:
                grp = await db.get(Group, it.group_id)
                if grp and not grp.allow_save:
                    continue
            accessible.append(it)
        except HTTPException:
            continue
    return await serialize_items(db, accessible, current_user.id)


@router.post("/{collection_id}/items/{item_id}", status_code=status.HTTP_201_CREATED)
async def add_item_to_collection(
    collection_id: uuid.UUID,
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    coll = await _get_owned_collection(db, collection_id, current_user.id)
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    await ensure_can_access_item(db, item, current_user)

    if item.view_once or item.pin_hash or item.max_views is not None:
        raise HTTPException(status_code=403, detail="Protected items cannot be saved to collections")
    if item.group_id is not None:
        grp = await db.get(Group, item.group_id)
        if grp and not grp.allow_save:
            raise HTTPException(status_code=403, detail="Saving items from this group is disabled by the owner")

    existing = await db.get(CollectionItem, {"collection_id": coll.id, "item_id": item.id})
    if not existing:
        db.add(CollectionItem(collection_id=coll.id, item_id=item.id))
        await db.commit()
    return {"status": "saved", "collection_id": str(coll.id), "item_id": str(item.id)}


@router.delete("/{collection_id}/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_item_from_collection(
    collection_id: uuid.UUID,
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    coll = await _get_owned_collection(db, collection_id, current_user.id)
    existing = await db.get(CollectionItem, {"collection_id": coll.id, "item_id": item_id})
    if existing:
        await db.delete(existing)
        await db.commit()
