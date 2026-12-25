import asyncio
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.deps import require_group_member
from app.core.security import decode_token
from app.routers.public import _get_public_group, check_group_pin
from app.services.realtime import realtime_hub

router = APIRouter(tags=["realtime"])


async def _sse_generator(request: Request, channels: list[str]):
    q = realtime_hub.subscribe(channels)
    try:
        yield "event: connected\ndata: {}\n\n"
        while True:
            if await request.is_disconnected():
                break
            try:
                frame = await asyncio.wait_for(q.get(), timeout=25.0)
                if frame is None:
                    break
                yield frame
            except asyncio.TimeoutError:
                yield ": ping\n\n"
    finally:
        realtime_hub.unsubscribe(channels, q)


@router.get("/api/events/stream")
async def stream_events(
    request: Request,
    token: str = Query(...),
    group_id: uuid.UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    if not realtime_hub.can_accept():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Realtime stream capacity reached, please retry shortly",
        )
    user_id_str = decode_token(token, expected_type="access")
    if not user_id_str:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    try:
        user_id = uuid.UUID(user_id_str)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject")

    channels = [f"user:{user_id}"]
    if group_id:
        await require_group_member(db, group_id, user_id)
        channels.append(f"group:{group_id}")

    return StreamingResponse(
        _sse_generator(request, channels),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/api/public/groups/{public_token}/events")
async def stream_public_events(
    request: Request,
    public_token: str,
    pin: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    if not realtime_hub.can_accept():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Realtime stream capacity reached, please retry shortly",
        )
    group = await _get_public_group(db, public_token)
    check_group_pin(group, pin)
    return StreamingResponse(
        _sse_generator(request, [f"public:{group.public_token}"]),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
