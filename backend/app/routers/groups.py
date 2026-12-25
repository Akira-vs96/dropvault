from datetime import datetime, timezone
import uuid
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.deps import get_current_user, require_group_member
from app.core.security import generate_token, hash_password
from app.models.models import Group, GroupMember, Item, User
from app.schemas.schemas import (
    GroupCreateRequest,
    GroupMemberInviteRequest,
    GroupMemberResponse,
    GroupMemberRoleUpdateRequest,
    GroupResponse,
    GroupUpdateRequest,
)
from app.services.storage import delete_object_async

router = APIRouter(prefix="/api/groups", tags=["groups"])


async def _serialize_groups(db: AsyncSession, rows: list[tuple[Group, str | None]]) -> list[GroupResponse]:
    if not rows:
        return []
    group_ids = [g.id for g, _ in rows]
    now = datetime.now(timezone.utc)

    m_res = await db.execute(
        select(GroupMember.group_id, func.count(GroupMember.id))
        .where(GroupMember.group_id.in_(group_ids))
        .group_by(GroupMember.group_id)
    )
    member_counts: dict[uuid.UUID, int] = dict(m_res.all())

    i_res = await db.execute(
        select(Item.group_id, func.count(Item.id))
        .where(
            Item.group_id.in_(group_ids),
            or_(Item.expires_at.is_(None), Item.expires_at > now),
        )
        .group_by(Item.group_id)
    )
    item_counts: dict[uuid.UUID, int] = dict(i_res.all())

    return [
        GroupResponse(
            id=group.id,
            name=group.name,
            description=group.description,
            owner_id=group.owner_id,
            visibility=group.visibility,
            allow_save=group.allow_save,
            allow_download=group.allow_download,
            has_pin=bool(group.pin_hash),
            invite_token=group.invite_token,
            default_invite_role=group.default_invite_role,
            public_token=group.public_token,
            my_role=my_role,
            member_count=member_counts.get(group.id, 0),
            item_count=item_counts.get(group.id, 0),
            created_at=group.created_at,
            updated_at=group.updated_at,
        )
        for group, my_role in rows
    ]


async def _serialize_group(db: AsyncSession, group: Group, my_role: str | None) -> GroupResponse:
    return (await _serialize_groups(db, [(group, my_role)]))[0]


@router.get("", response_model=list[GroupResponse])
async def list_groups(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Group, GroupMember.role)
        .join(GroupMember, GroupMember.group_id == Group.id)
        .where(GroupMember.user_id == current_user.id)
        .order_by(Group.created_at.desc())
    )
    res = await db.execute(stmt)
    rows = [(grp, role) for grp, role in res.all()]
    return await _serialize_groups(db, rows)


@router.post("", response_model=GroupResponse, status_code=status.HTTP_201_CREATED)
async def create_group(
    payload: GroupCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pin_hash = hash_password(payload.pin.strip()) if payload.pin and payload.pin.strip() else None
    group = Group(
        name=payload.name.strip(),
        description=payload.description.strip() if payload.description else None,
        owner_id=current_user.id,
        visibility=payload.visibility,
        allow_save=payload.allow_save,
        allow_download=payload.allow_download,
        pin_hash=pin_hash,
        invite_token=generate_token(12),
        default_invite_role=payload.default_invite_role,
        public_token=generate_token(12),
    )
    db.add(group)
    await db.flush()

    db.add(GroupMember(group_id=group.id, user_id=current_user.id, role="owner"))
    await db.commit()
    await db.refresh(group)
    return await _serialize_group(db, group, "owner")


@router.get("/{group_id}", response_model=GroupResponse)
async def get_group(
    group_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, membership = await require_group_member(db, group_id, current_user.id)
    return await _serialize_group(db, group, membership.role)


@router.patch("/{group_id}", response_model=GroupResponse)
async def update_group(
    group_id: uuid.UUID,
    payload: GroupUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, membership = await require_group_member(db, group_id, current_user.id, min_roles=("owner",))
    if payload.name is not None:
        group.name = payload.name.strip()
    if payload.description is not None:
        group.description = payload.description.strip() or None
    if payload.visibility is not None:
        group.visibility = payload.visibility
    if payload.allow_save is not None:
        group.allow_save = payload.allow_save
    if payload.allow_download is not None:
        group.allow_download = payload.allow_download
    if payload.clear_pin:
        group.pin_hash = None
    elif payload.pin is not None and payload.pin.strip():
        group.pin_hash = hash_password(payload.pin.strip())
    if payload.default_invite_role is not None:
        group.default_invite_role = payload.default_invite_role

    await db.commit()
    await db.refresh(group)
    return await _serialize_group(db, group, membership.role)


@router.delete("/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_group(
    group_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, _ = await require_group_member(db, group_id, current_user.id, min_roles=("owner",))

    # Reclaim storage quota & schedule async R2 cleanup for all file items in this group
    files_res = await db.execute(
        select(Item.file_key, Item.file_size, Item.owner_id).where(
            Item.group_id == group.id,
            Item.file_key.is_not(None),
        )
    )
    file_keys: list[str] = []
    reclaim_by_owner: dict[uuid.UUID, int] = {}
    for file_key, file_size, owner_id in files_res.all():
        if file_key:
            file_keys.append(file_key)
        if file_size and owner_id:
            reclaim_by_owner[owner_id] = reclaim_by_owner.get(owner_id, 0) + file_size

    if reclaim_by_owner:
        owners_res = await db.execute(select(User).where(User.id.in_(reclaim_by_owner.keys())))
        for owner in owners_res.scalars().all():
            owner.storage_used_bytes = max(0, owner.storage_used_bytes - reclaim_by_owner[owner.id])

    await db.delete(group)
    await db.commit()

    for fk in file_keys:
        background_tasks.add_task(delete_object_async, fk)


@router.post("/{group_id}/regenerate-invite", response_model=GroupResponse)
async def regenerate_invite_token(
    group_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, membership = await require_group_member(db, group_id, current_user.id, min_roles=("owner",))
    group.invite_token = generate_token(12)
    await db.commit()
    await db.refresh(group)
    return await _serialize_group(db, group, membership.role)


@router.post("/{group_id}/regenerate-public-link", response_model=GroupResponse)
async def regenerate_public_token(
    group_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, membership = await require_group_member(db, group_id, current_user.id, min_roles=("owner",))
    group.public_token = generate_token(12)
    await db.commit()
    await db.refresh(group)
    return await _serialize_group(db, group, membership.role)


@router.get("/{group_id}/members", response_model=list[GroupMemberResponse])
async def list_members(
    group_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await require_group_member(db, group_id, current_user.id)
    stmt = (
        select(GroupMember, User)
        .join(User, User.id == GroupMember.user_id)
        .where(GroupMember.group_id == group_id)
        .order_by(GroupMember.joined_at.asc())
    )
    res = await db.execute(stmt)
    return [
        GroupMemberResponse(
            id=gm.id,
            user_id=u.id,
            username=u.username,
            email=u.email,
            display_name=u.display_name,
            role=gm.role,
            joined_at=gm.joined_at,
        )
        for gm, u in res.all()
    ]


@router.post("/{group_id}/members", response_model=GroupMemberResponse, status_code=status.HTTP_201_CREATED)
async def invite_member(
    group_id: uuid.UUID,
    payload: GroupMemberInviteRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await require_group_member(db, group_id, current_user.id, min_roles=("owner",))
    ident = payload.identifier.strip().lower()
    u_res = await db.execute(
        select(User).where(or_(func.lower(User.email) == ident, func.lower(User.username) == ident))
    )
    target_user = u_res.scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    existing = await db.execute(
        select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == target_user.id)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="User is already a member")

    gm = GroupMember(group_id=group_id, user_id=target_user.id, role=payload.role)
    db.add(gm)
    await db.commit()
    await db.refresh(gm)

    return GroupMemberResponse(
        id=gm.id,
        user_id=target_user.id,
        username=target_user.username,
        email=target_user.email,
        display_name=target_user.display_name,
        role=gm.role,
        joined_at=gm.joined_at,
    )


@router.patch("/{group_id}/members/{member_user_id}", response_model=GroupMemberResponse)
async def update_member_role(
    group_id: uuid.UUID,
    member_user_id: uuid.UUID,
    payload: GroupMemberRoleUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, _ = await require_group_member(db, group_id, current_user.id, min_roles=("owner",))
    if member_user_id == group.owner_id:
        raise HTTPException(status_code=400, detail="Cannot change owner role")

    res = await db.execute(
        select(GroupMember, User)
        .join(User, User.id == GroupMember.user_id)
        .where(GroupMember.group_id == group_id, GroupMember.user_id == member_user_id)
    )
    row = res.first()
    if not row:
        raise HTTPException(status_code=404, detail="Member not found")
    gm, target_user = row
    gm.role = payload.role
    await db.commit()
    await db.refresh(gm)

    return GroupMemberResponse(
        id=gm.id,
        user_id=target_user.id,
        username=target_user.username,
        email=target_user.email,
        display_name=target_user.display_name,
        role=gm.role,
        joined_at=gm.joined_at,
    )


@router.delete("/{group_id}/members/{member_user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    group_id: uuid.UUID,
    member_user_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    group, _ = await require_group_member(db, group_id, current_user.id, min_roles=("owner", "editor", "viewer"))
    if member_user_id != current_user.id:
        await require_group_member(db, group_id, current_user.id, min_roles=("owner",))
    if member_user_id == group.owner_id:
        raise HTTPException(status_code=400, detail="Owner cannot leave without deleting the group")

    res = await db.execute(
        select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == member_user_id)
    )
    gm = res.scalar_one_or_none()
    if gm:
        await db.delete(gm)
        await db.commit()


@router.post("/join/{invite_token}", response_model=GroupResponse)
async def join_group_by_token(
    invite_token: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Group).where(Group.invite_token == invite_token))
    group = res.scalar_one_or_none()
    if not group:
        raise HTTPException(status_code=404, detail="Invalid or expired invite link")

    existing_res = await db.execute(
        select(GroupMember).where(GroupMember.group_id == group.id, GroupMember.user_id == current_user.id)
    )
    existing = existing_res.scalar_one_or_none()
    if existing:
        return await _serialize_group(db, group, existing.role)

    gm = GroupMember(group_id=group.id, user_id=current_user.id, role=group.default_invite_role)
    db.add(gm)
    await db.commit()
    return await _serialize_group(db, group, gm.role)
