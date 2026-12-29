import asyncio
from datetime import datetime, timezone
import uuid
from fastapi import BackgroundTasks, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import AsyncSessionLocal, get_db
from app.core.security import decode_token, verify_password
from app.models.models import Favorite, Group, GroupMember, Item, ItemComment, ItemReaction, ItemView, User
from app.schemas.schemas import ItemResponse, ItemRevealResponse, ReactionSummary
from app.services.storage import create_presigned_download_url, delete_object_async

bearer_scheme = HTTPBearer(auto_error=False)


def is_item_expired(item: Item, now: datetime | None = None) -> bool:
    """Safely check item expiration across timezone-aware (Postgres) and naive (SQLite) datetimes."""
    if item.expires_at is None:
        return False
    ref = now or datetime.now(timezone.utc)
    exp = item.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    return exp <= ref


async def get_global_storage_used_bytes(db: AsyncSession) -> int:
    """Total active file bytes across all users and guest uploads."""
    from sqlalchemy import or_

    now = datetime.now(timezone.utc)
    res = await db.execute(
        select(func.coalesce(func.sum(Item.file_size), 0)).where(
            Item.type == "file",
            Item.file_size.is_not(None),
            or_(Item.expires_at.is_(None), Item.expires_at > now),
        )
    )
    return int(res.scalar_one() or 0)


async def get_group_guest_storage_used_bytes(db: AsyncSession, group_id: uuid.UUID) -> int:
    """Total active guest-uploaded file bytes inside a specific public_drop group."""
    from sqlalchemy import or_

    now = datetime.now(timezone.utc)
    res = await db.execute(
        select(func.coalesce(func.sum(Item.file_size), 0)).where(
            Item.group_id == group_id,
            Item.owner_id.is_(None),
            Item.type == "file",
            Item.file_size.is_not(None),
            or_(Item.expires_at.is_(None), Item.expires_at > now),
        )
    )
    return int(res.scalar_one() or 0)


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
    db: AsyncSession,
    items: list[Item],
    current_user_id: uuid.UUID | None = None,
    guest_viewer_id: str | None = None,
) -> list[ItemResponse]:
    if not items:
        return []

    item_ids = [it.id for it in items]
    fav_ids: set[uuid.UUID] = set()
    if current_user_id:
        fav_res = await db.execute(
            select(Favorite.item_id).where(Favorite.user_id == current_user_id, Favorite.item_id.in_(item_ids))
        )
        fav_ids = set(fav_res.scalars().all())

    # Batch-fetch per-viewer view counts for group items
    my_views_map: dict[uuid.UUID, int] = {}
    clean_guest_id = guest_viewer_id.strip()[:64] if guest_viewer_id and guest_viewer_id.strip() else None
    if current_user_id:
        v_res = await db.execute(
            select(ItemView.item_id, ItemView.view_count).where(
                ItemView.user_id == current_user_id, ItemView.item_id.in_(item_ids)
            )
        )
        my_views_map = dict(v_res.all())
    elif clean_guest_id:
        v_res = await db.execute(
            select(ItemView.item_id, ItemView.view_count).where(
                ItemView.guest_viewer_id == clean_guest_id, ItemView.item_id.in_(item_ids)
            )
        )
        my_views_map = dict(v_res.all())

    # Batch-fetch reactions & comment counts
    react_res = await db.execute(
        select(ItemReaction.item_id, ItemReaction.emoji, ItemReaction.user_id).where(
            ItemReaction.item_id.in_(item_ids)
        )
    )
    react_map: dict[uuid.UUID, dict[str, tuple[int, bool]]] = {}
    for i_id, emoji, r_uid in react_res.all():
        by_emoji = react_map.setdefault(i_id, {})
        cnt, mine = by_emoji.get(emoji, (0, False))
        by_emoji[emoji] = (cnt + 1, mine or (current_user_id is not None and r_uid == current_user_id))

    comm_res = await db.execute(
        select(ItemComment.item_id, func.count(ItemComment.id))
        .where(ItemComment.item_id.in_(item_ids))
        .group_by(ItemComment.item_id)
    )
    comment_counts: dict[uuid.UUID, int] = dict(comm_res.all())

    owner_ids = {it.owner_id for it in items if it.owner_id is not None}
    owners_map: dict[uuid.UUID, str] = {}
    if owner_ids:
        u_res = await db.execute(select(User.id, User.display_name, User.username).where(User.id.in_(owner_ids)))
        for uid, dname, uname in u_res.all():
            owners_map[uid] = dname or uname

    group_ids = {it.group_id for it in items if it.group_id is not None}
    groups_map: dict[uuid.UUID, str] = {}
    groups_allow_save: dict[uuid.UUID, bool] = {}
    groups_allow_download: dict[uuid.UUID, bool] = {}
    if group_ids:
        g_res = await db.execute(
            select(Group.id, Group.name, Group.allow_save, Group.allow_download).where(Group.id.in_(group_ids))
        )
        for gid, gname, allow_save, allow_download in g_res.all():
            groups_map[gid] = gname
            groups_allow_save[gid] = allow_save
            groups_allow_download[gid] = allow_download

    out: list[ItemResponse] = []
    for it in items:
        is_author = current_user_id is not None and it.owner_id == current_user_id
        is_view_once = bool(it.view_once)
        has_pin = bool(it.pin_hash)

        # In groups, hide view-once / max-views items ONLY for viewers who already exhausted their views
        if it.group_id is not None and not is_author:
            viewer_views = my_views_map.get(it.id, 0)
            if (is_view_once and viewer_views >= 1) or (
                it.max_views is not None and viewer_views >= it.max_views
            ):
                continue
            effective_view_count = viewer_views
        else:
            effective_view_count = it.view_count

        author_name = (
            owners_map.get(it.owner_id)
            if it.owner_id
            else (it.guest_author_name or "Guest")
        )
        is_protected = is_view_once or has_pin or (it.max_views is not None)
        can_save = (not is_protected or is_author) and (
            it.group_id is None or groups_allow_save.get(it.group_id, True)
        )
        can_download = (not is_view_once or is_author) and (
            it.group_id is None or groups_allow_download.get(it.group_id, True)
        )
        reactions_list = [
            ReactionSummary(emoji=em, count=cnt, reacted_by_me=mine)
            for em, (cnt, mine) in react_map.get(it.id, {}).items()
        ]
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
                content=None if is_protected else it.content,
                og_title=None if is_protected else it.og_title,
                og_description=None if is_protected else it.og_description,
                og_image=None if is_protected else it.og_image,
                og_favicon=it.og_favicon,
                file_key=it.file_key,
                file_name=it.file_name,
                file_mime=it.file_mime,
                file_size=it.file_size,
                tags=list(it.tags or []),
                is_pinned=it.is_pinned,
                is_favorite=it.id in fav_ids,
                view_once=is_view_once,
                view_once_duration_sec=it.view_once_duration_sec if is_view_once else None,
                view_once_after_audio=bool(it.view_once_after_audio) if is_view_once else False,
                has_pin=has_pin,
                max_views=it.max_views,
                view_count=effective_view_count,
                is_author=is_author,
                can_save=can_save,
                can_download=can_download,
                reactions=reactions_list,
                comment_count=comment_counts.get(it.id, 0),
                expires_at=it.expires_at,
                created_at=it.created_at,
                updated_at=it.updated_at,
            )
        )
    return out


async def _delayed_delete_r2(file_key: str, delay_seconds: int = 3600) -> None:
    try:
        await asyncio.sleep(delay_seconds)
        await delete_object_async(file_key)
    except asyncio.CancelledError:
        return


async def reveal_and_maybe_burn_item(
    db: AsyncSession,
    item: Item,
    background_tasks: BackgroundTasks,
    pin: str | None = None,
    current_user_id: uuid.UUID | None = None,
    guest_viewer_id: str | None = None,
) -> ItemRevealResponse:
    """Return full content / inline preview URL, enforcing PIN & per-user view_once/max_views in groups."""
    if item.pin_hash:
        if not pin:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="PIN_REQUIRED")
        if not verify_password(pin, item.pin_hash):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="INVALID_PIN")

    is_group_item = item.group_id is not None
    is_author = is_group_item and current_user_id is not None and item.owner_id == current_user_id

    is_view_once = bool(item.view_once)
    can_download = (not is_view_once) or is_author
    if can_download and item.group_id:
        grp = await db.get(Group, item.group_id)
        if grp and not grp.allow_download:
            can_download = False

    # Author of a group item can always re-view and manage it without burning
    if is_author:
        view_url = None
        if item.type == "file" and item.file_key:
            view_url = create_presigned_download_url(item.file_key, item.file_name, inline=True)
        return ItemRevealResponse(
            id=item.id,
            type=item.type,
            title=item.title,
            content=item.content,
            view_url=view_url,
            file_name=item.file_name,
            file_mime=item.file_mime,
            burned=False,
            view_once=False,
            view_once_duration_sec=None,
            view_once_after_audio=False,
            remaining_views=None,
            can_download=can_download,
        )

    # Group item viewed by another participant or guest -> track per-viewer, do NOT delete item for everyone
    if is_group_item:
        clean_guest_id = guest_viewer_id.strip()[:64] if guest_viewer_id and guest_viewer_id.strip() else None
        iv: ItemView | None = None
        if current_user_id is not None:
            res = await db.execute(
                select(ItemView).where(ItemView.item_id == item.id, ItemView.user_id == current_user_id)
            )
            iv = res.scalar_one_or_none()
        elif clean_guest_id:
            res = await db.execute(
                select(ItemView).where(ItemView.item_id == item.id, ItemView.guest_viewer_id == clean_guest_id)
            )
            iv = res.scalar_one_or_none()

        current_viewer_views = iv.view_count if iv else 0
        if (is_view_once and current_viewer_views >= 1) or (
            item.max_views is not None and current_viewer_views >= item.max_views
        ):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found or already burned")

        if current_user_id is not None or clean_guest_id:
            if iv is None:
                iv = ItemView(
                    item_id=item.id,
                    user_id=current_user_id,
                    guest_viewer_id=None if current_user_id is not None else clean_guest_id,
                    view_count=1,
                    last_viewed_at=datetime.now(timezone.utc),
                )
                db.add(iv)
            else:
                iv.view_count += 1
                iv.last_viewed_at = datetime.now(timezone.utc)
            viewer_views_after = iv.view_count
        else:
            viewer_views_after = 1

        item.view_count = (item.view_count or 0) + 1
        should_burn_for_viewer = is_view_once or (
            item.max_views is not None and viewer_views_after >= item.max_views
        )
        remaining_views = (
            0
            if is_view_once
            else (max(0, item.max_views - viewer_views_after) if item.max_views is not None else None)
        )

        view_once_duration_sec = item.view_once_duration_sec if is_view_once else None
        view_once_after_audio = bool(item.view_once_after_audio) if is_view_once else False

        burn_media_ttl = 3600
        if should_burn_for_viewer and is_view_once and view_once_duration_sec and not view_once_after_audio:
            burn_media_ttl = max(300, view_once_duration_sec + 120)

        view_url = None
        if item.type == "file" and item.file_key:
            ttl = burn_media_ttl if should_burn_for_viewer else None
            view_url = create_presigned_download_url(item.file_key, item.file_name, inline=True, expires_in=ttl)

        await db.commit()
        return ItemRevealResponse(
            id=item.id,
            type=item.type,
            title=item.title,
            content=item.content,
            view_url=view_url,
            file_name=item.file_name,
            file_mime=item.file_mime,
            burned=should_burn_for_viewer,
            view_once=is_view_once,
            view_once_duration_sec=view_once_duration_sec,
            view_once_after_audio=view_once_after_audio,
            remaining_views=remaining_views,
            can_download=can_download,
        )

    # Personal vault item (sole owner) -> burn & delete on reveal
    item.view_count = (item.view_count or 0) + 1
    should_burn = is_view_once or (
        item.max_views is not None and item.view_count >= item.max_views
    )
    remaining_views = (
        0
        if is_view_once
        else (max(0, item.max_views - item.view_count) if item.max_views is not None else None)
    )

    view_once_duration_sec = item.view_once_duration_sec if is_view_once else None
    view_once_after_audio = bool(item.view_once_after_audio) if is_view_once else False

    burn_media_ttl = 3600
    if should_burn and is_view_once and view_once_duration_sec and not view_once_after_audio:
        burn_media_ttl = max(300, view_once_duration_sec + 120)

    view_url = None
    if item.type == "file" and item.file_key:
        ttl = burn_media_ttl if should_burn else None
        view_url = create_presigned_download_url(item.file_key, item.file_name, inline=True, expires_in=ttl)

    resp = ItemRevealResponse(
        id=item.id,
        type=item.type,
        title=item.title,
        content=item.content,
        view_url=view_url,
        file_name=item.file_name,
        file_mime=item.file_mime,
        burned=should_burn,
        view_once=is_view_once,
        view_once_duration_sec=view_once_duration_sec,
        view_once_after_audio=view_once_after_audio,
        remaining_views=remaining_views,
        can_download=can_download,
    )

    if should_burn:
        if item.file_key:
            if item.file_size and item.owner_id:
                owner = await db.get(User, item.owner_id)
                if owner:
                    owner.storage_used_bytes = max(0, owner.storage_used_bytes - item.file_size)
            background_tasks.add_task(_delayed_delete_r2, item.file_key, burn_media_ttl)
        await db.delete(item)
        await db.commit()
    else:
        await db.commit()

    return resp


async def remove_item_with_storage(db: AsyncSession, item: Item) -> None:
    """Delete an item's R2 object asynchronously, reclaim storage quota, and delete the DB row."""
    if item.file_key:
        await delete_object_async(item.file_key)
        if item.file_size and item.owner_id:
            owner = await db.get(User, item.owner_id)
            if owner:
                owner.storage_used_bytes = max(0, owner.storage_used_bytes - item.file_size)
    await db.delete(item)


async def purge_expired_items(db: AsyncSession) -> int:
    """Delete any expired drops and reclaim R2 storage & user quota in batched queries."""
    now = datetime.now(timezone.utc)
    res = await db.execute(select(Item).where(Item.expires_at.is_not(None), Item.expires_at <= now))
    expired = list(res.scalars().all())
    if not expired:
        return 0

    reclaim_by_owner: dict[uuid.UUID, int] = {}
    file_keys: list[str] = []
    for item in expired:
        if item.file_key:
            file_keys.append(item.file_key)
            if item.file_size and item.owner_id:
                reclaim_by_owner[item.owner_id] = reclaim_by_owner.get(item.owner_id, 0) + item.file_size
        await db.delete(item)

    if reclaim_by_owner:
        owners_res = await db.execute(select(User).where(User.id.in_(reclaim_by_owner.keys())))
        for owner in owners_res.scalars().all():
            owner.storage_used_bytes = max(0, owner.storage_used_bytes - reclaim_by_owner[owner.id])

    await db.commit()
    for fk in file_keys:
        await delete_object_async(fk)
    return len(expired)


async def purge_expired_items_bg() -> None:
    """Run expired-item cleanup in a dedicated session for BackgroundTasks."""
    async with AsyncSessionLocal() as session:
        await purge_expired_items(session)
