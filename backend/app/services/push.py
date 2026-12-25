import asyncio
import json
import uuid
from pywebpush import WebPushException, webpush
from sqlalchemy import select
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.models.models import GroupMember, PushSubscription

settings = get_settings()


async def send_group_push_notification(
    group_id: uuid.UUID,
    group_name: str,
    exclude_user_id: uuid.UUID | None,
    title: str,
    body: str,
    url: str,
) -> None:
    """Send optional Web Push notifications to group members when VAPID keys are configured."""
    if not settings.VAPID_PUBLIC_KEY or not settings.VAPID_PRIVATE_KEY:
        return

    async with AsyncSessionLocal() as db:
        member_stmt = select(GroupMember.user_id).where(GroupMember.group_id == group_id)
        if exclude_user_id:
            member_stmt = member_stmt.where(GroupMember.user_id != exclude_user_id)
        member_res = await db.execute(member_stmt)
        member_ids = list(member_res.scalars().all())
        if not member_ids:
            return

        sub_res = await db.execute(
            select(PushSubscription).where(PushSubscription.user_id.in_(member_ids))
        )
        subs = list(sub_res.scalars().all())
        if not subs:
            return

        payload = json.dumps({"title": title, "body": f"[{group_name}] {body}", "url": url})
        stale_subs: list[PushSubscription] = []
        for sub in subs:
            try:
                await asyncio.to_thread(
                    webpush,
                    subscription_info={
                        "endpoint": sub.endpoint,
                        "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
                    },
                    data=payload,
                    vapid_private_key=settings.VAPID_PRIVATE_KEY,
                    vapid_claims={"sub": settings.VAPID_SUBJECT},
                    ttl=3600,
                )
            except WebPushException as exc:
                status_code = getattr(getattr(exc, "response", None), "status_code", None)
                if status_code in (404, 410):
                    stale_subs.append(sub)
            except Exception:
                continue

        if stale_subs:
            for s in stale_subs:
                await db.delete(s)
            await db.commit()
