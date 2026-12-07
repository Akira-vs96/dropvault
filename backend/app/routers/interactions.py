import uuid
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.deps import ensure_can_access_item, get_current_user, require_group_member
from app.models.models import Group, Item, ItemComment, ItemReaction, User
from app.routers.public import _get_public_group, check_group_pin
from app.schemas.schemas import (
    CommentCreateRequest,
    CommentResponse,
    ReactionSummary,
    ReactionToggleRequest,
)
from app.services.realtime import realtime_hub

router = APIRouter(tags=["interactions"])

ALLOWED_EMOJIS = {"👍", "❤️", "🔥", "✅", "👀", "😂"}


def _publish_item_interaction(group: Group | None, owner_id: uuid.UUID | None, item_id: uuid.UUID, event_type: str) -> None:
    payload = {"item_id": str(item_id)}
    if group:
        realtime_hub.publish(f"group:{group.id}", event_type, payload)
        if group.visibility != "private":
            realtime_hub.publish(f"public:{group.public_token}", event_type, payload)
    elif owner_id:
        realtime_hub.publish(f"user:{owner_id}", event_type, payload)


@router.post("/api/items/{item_id}/reactions", response_model=list[ReactionSummary])
async def toggle_reaction(
    item_id: uuid.UUID,
    payload: ReactionToggleRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    emoji = payload.emoji.strip()
    if emoji not in ALLOWED_EMOJIS:
        raise HTTPException(status_code=400, detail="Unsupported emoji reaction")

    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    await ensure_can_access_item(db, item, current_user)

    res = await db.execute(
        select(ItemReaction).where(
            ItemReaction.item_id == item.id,
            ItemReaction.user_id == current_user.id,
            ItemReaction.emoji == emoji,
        )
    )
    existing = res.scalar_one_or_none()
    if existing:
        await db.delete(existing)
    else:
        db.add(ItemReaction(item_id=item.id, user_id=current_user.id, emoji=emoji))
    await db.commit()

    group = await db.get(Group, item.group_id) if item.group_id else None
    _publish_item_interaction(group, item.owner_id, item.id, "reaction_updated")

    all_res = await db.execute(
        select(ItemReaction.emoji, ItemReaction.user_id).where(ItemReaction.item_id == item.id)
    )
    counts: dict[str, tuple[int, bool]] = {}
    for em, r_uid in all_res.all():
        c, mine = counts.get(em, (0, False))
        counts[em] = (c + 1, mine or (r_uid == current_user.id))
    return [ReactionSummary(emoji=em, count=c, reacted_by_me=mine) for em, (c, mine) in counts.items()]


@router.get("/api/items/{item_id}/comments", response_model=list[CommentResponse])
async def list_comments(
    item_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    role = await ensure_can_access_item(db, item, current_user)

    res = await db.execute(
        select(ItemComment).where(ItemComment.item_id == item.id).order_by(ItemComment.created_at.asc())
    )
    comments = list(res.scalars().all())
    u_ids = {c.user_id for c in comments if c.user_id is not None}
    names: dict[uuid.UUID, str] = {}
    if u_ids:
        u_res = await db.execute(select(User.id, User.display_name, User.username).where(User.id.in_(u_ids)))
        for uid, dname, uname in u_res.all():
            names[uid] = dname or uname

    return [
        CommentResponse(
            id=c.id,
            item_id=c.item_id,
            author_name=names.get(c.user_id, c.guest_author_name or "Guest") if c.user_id else (c.guest_author_name or "Guest"),
            body=c.body,
            can_delete=(c.user_id == current_user.id or role == "owner"),
            created_at=c.created_at,
        )
        for c in comments
    ]


@router.post("/api/items/{item_id}/comments", response_model=CommentResponse, status_code=status.HTTP_201_CREATED)
async def create_comment(
    item_id: uuid.UUID,
    payload: CommentCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    await ensure_can_access_item(db, item, current_user)

    comment = ItemComment(
        item_id=item.id,
        user_id=current_user.id,
        body=payload.body.strip(),
    )
    db.add(comment)
    await db.commit()
    await db.refresh(comment)

    group = await db.get(Group, item.group_id) if item.group_id else None
    _publish_item_interaction(group, item.owner_id, item.id, "comment_created")

    return CommentResponse(
        id=comment.id,
        item_id=comment.item_id,
        author_name=current_user.display_name or current_user.username,
        body=comment.body,
        can_delete=True,
        created_at=comment.created_at,
    )


@router.delete("/api/items/{item_id}/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(
    item_id: uuid.UUID,
    comment_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    role = await ensure_can_access_item(db, item, current_user)
    comment = await db.get(ItemComment, comment_id)
    if not comment or comment.item_id != item.id:
        raise HTTPException(status_code=404, detail="Comment not found")
    if comment.user_id != current_user.id and role != "owner":
        raise HTTPException(status_code=403, detail="Cannot delete this comment")

    await db.delete(comment)
    await db.commit()
    group = await db.get(Group, item.group_id) if item.group_id else None
    _publish_item_interaction(group, item.owner_id, item.id, "comment_deleted")


# ---------- Public Guest Comments ----------
@router.get("/api/public/groups/{public_token}/items/{item_id}/comments", response_model=list[CommentResponse])
async def guest_list_comments(
    public_token: str,
    item_id: uuid.UUID,
    x_group_pin: str | None = Header(default=None),
    pin: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin or pin)
    item = await db.get(Item, item_id)
    if not item or item.group_id != group.id:
        raise HTTPException(status_code=404, detail="Item not found")

    res = await db.execute(
        select(ItemComment).where(ItemComment.item_id == item.id).order_by(ItemComment.created_at.asc())
    )
    comments = list(res.scalars().all())
    u_ids = {c.user_id for c in comments if c.user_id is not None}
    names: dict[uuid.UUID, str] = {}
    if u_ids:
        u_res = await db.execute(select(User.id, User.display_name, User.username).where(User.id.in_(u_ids)))
        for uid, dname, uname in u_res.all():
            names[uid] = dname or uname

    return [
        CommentResponse(
            id=c.id,
            item_id=c.item_id,
            author_name=names.get(c.user_id, c.guest_author_name or "Guest") if c.user_id else (c.guest_author_name or "Guest"),
            body=c.body,
            can_delete=False,
            created_at=c.created_at,
        )
        for c in comments
    ]


@router.post("/api/public/groups/{public_token}/items/{item_id}/comments", response_model=CommentResponse, status_code=status.HTTP_201_CREATED)
async def guest_create_comment(
    public_token: str,
    item_id: uuid.UUID,
    payload: CommentCreateRequest,
    x_group_pin: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    group = await _get_public_group(db, public_token)
    check_group_pin(group, x_group_pin)
    if group.visibility != "public_drop":
        raise HTTPException(status_code=403, detail="Guests cannot comment in view-only groups")
    item = await db.get(Item, item_id)
    if not item or item.group_id != group.id:
        raise HTTPException(status_code=404, detail="Item not found")

    guest_name = (payload.guest_author_name or "Guest").strip()[:48] or "Guest"
    comment = ItemComment(
        item_id=item.id,
        user_id=None,
        guest_author_name=guest_name,
        body=payload.body.strip(),
    )
    db.add(comment)
    await db.commit()
    await db.refresh(comment)
    _publish_item_interaction(group, None, item.id, "comment_created")

    return CommentResponse(
        id=comment.id,
        item_id=comment.item_id,
        author_name=guest_name,
        body=comment.body,
        can_delete=False,
        created_at=comment.created_at,
    )
