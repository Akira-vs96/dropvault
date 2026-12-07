import asyncio
from datetime import datetime, timezone
import uuid
from fastapi import BackgroundTasks, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.security import decode_token
from app.models.models import Favorite, Group, GroupMember, Item, User
from app.schemas.schemas import ItemResponse, ItemRevealResponse
from app.services.storage import create_presigned_download_url, delete_object

bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if not creds:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    user_id_str = decode_token(creds.credentials, expected_type="access")
    if not user_id_str:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    try:
        user_id = uuid.UUID(user_id_str)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject")

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


async def get_group_membership(
    db: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[Group, GroupMember | None]:
    group = await db.get(Group, group_id)
    if not group:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found")
    stmt = select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id)
    res = await db.execute(stmt)
    return group, res.scalar_one_or_none()


async def require_group_member(
    db: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID, min_roles: tuple[str, ...] = ("owner", "editor", "viewer")
) -> tuple[Group, GroupMember]:
    group, membership = await get_group_membership(db, group_id, user_id)
    if not membership:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a member of this group")
    if membership.role not in min_roles:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient group permissions")
    return group, membership


async def ensure_can_access_item(db: AsyncSession, item: Item, user: User) -> str:
    """Verify the user can access the item and return their effective role ('owner'|'editor'|'viewer')."""
    if item.group_id is None:
        if item.owner_id != user.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
        return "owner"
    _, membership = await require_group_member(db, item.group_id, user.id)
    if item.owner_id == user.id and membership.role == "viewer":
        return "owner"
    return membership.role


async def serialize_items(
    db: AsyncSession, items: list[Item], current_user_id: uuid.UUID | None = None
) -> list[ItemResponse]:
    if not items:
        return []

    fav_ids: set[uuid.UUID] = set()
    if current_user_id:
        item_ids = [it.id for it in items]
        fav_res = await db.execute(
            select(Favorite.item_id).where(Favorite.user_id == current_user_id, Favorite.item_id.in_(item_ids))
        )
        fav_ids = set(fav_res.scalars().all())

    owner_ids = {it.owner_id for it in items if it.owner_id is not None}
    owners_map: dict[uuid.UUID, str] = {}
    if owner_ids:
        u_res = await db.execute(select(User.id, User.display_name, User.username).where(User.id.in_(owner_ids)))
        for uid, dname, uname in u_res.all():
            owners_map[uid] = dname or uname

    group_ids = {it.group_id for it in items if it.group_id is not None}
    groups_map: dict[uuid.UUID, str] = {}
    groups_allow_save: dict[uuid.UUID, bool] = {}
    if group_ids:
        g_res = await db.execute(select(Group.id, Group.name, Group.allow_save).where(Group.id.in_(group_ids)))
        for gid, gname, allow_save in g_res.all():
            groups_map[gid] = gname
            groups_allow_save[gid] = allow_save

    out: list[ItemResponse] = []
    for it in items:
        author_name = (
            owners_map.get(it.owner_id)
            if it.owner_id
            else (it.guest_author_name or "Guest")
        )
        is_view_once = bool(it.view_once)
        can_save = (not is_view_once) and (
            it.group_id is None or groups_allow_save.get(it.group_id, True)
        )
        out.append(
            ItemResponse(
                id=it.id,
                owner_id=it.owner_id,
                author_name=author_name,
                guest_author_name=it.guest_author_name,
                group_id=it.group_id,
                group_name=groups_map.get(it.group_id) if it.group_id else None,
                type=it.type,
                title=it.title,
                content=None if is_view_once else it.content,
                og_title=None if is_view_once else it.og_title,
                og_description=None if is_view_once else it.og_description,
                og_image=None if is_view_once else it.og_image,
                og_favicon=it.og_favicon,
                file_key=it.file_key,
                file_name=it.file_name,
                file_mime=it.file_mime,
                file_size=it.file_size,
                tags=list(it.tags or []),
                is_pinned=it.is_pinned,
                is_favorite=it.id in fav_ids,
                view_once=is_view_once,
                can_save=can_save,
                expires_at=it.expires_at,
                created_at=it.created_at,
                updated_at=it.updated_at,
            )
        )
    return out


async def _delayed_delete_r2(file_key: str) -> None:
    await asyncio.sleep(120)
    delete_object(file_key)


async def reveal_and_maybe_burn_item(
    db: AsyncSession, item: Item, background_tasks: BackgroundTasks
) -> ItemRevealResponse:
    """Return full content / short-lived inline preview URL, burning view-once items."""
    view_url = None
    if item.type == "file" and item.file_key:
        ttl = 90 if item.view_once else None
        view_url = create_presigned_download_url(item.file_key, item.file_name, inline=True, expires_in=ttl)

    resp = ItemRevealResponse(
        id=item.id,
        type=item.type,
        title=item.title,
        content=item.content,
        view_url=view_url,
        file_name=item.file_name,
        file_mime=item.file_mime,
        burned=bool(item.view_once),
    )

    if item.view_once:
        if item.file_key:
            if item.file_size and item.owner_id:
                owner = await db.get(User, item.owner_id)
                if owner:
                    owner.storage_used_bytes = max(0, owner.storage_used_bytes - item.file_size)
            background_tasks.add_task(_delayed_delete_r2, item.file_key)
        await db.delete(item)
        await db.commit()

    return resp


async def remove_item_with_storage(db: AsyncSession, item: Item) -> None:
    """Delete an item's R2 object, reclaim storage quota, and delete the DB row."""
    if item.file_key:
        delete_object(item.file_key)
        if item.file_size and item.owner_id:
            owner = await db.get(User, item.owner_id)
            if owner:
                owner.storage_used_bytes = max(0, owner.storage_used_bytes - item.file_size)
    await db.delete(item)


async def purge_expired_items(db: AsyncSession) -> int:
    """Delete any expired drops and reclaim R2 storage & user quota."""
    now = datetime.now(timezone.utc)
    res = await db.execute(select(Item).where(Item.expires_at.is_not(None), Item.expires_at <= now))
    expired = list(res.scalars().all())
    if not expired:
        return 0
    for item in expired:
        await remove_item_with_storage(db, item)
    await db.commit()
    return len(expired)
