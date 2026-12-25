import asyncio
import json
from typing import Any

MAX_SSE_CONNECTIONS = 200


class RealtimeHub:
    """In-memory pub/sub hub for Server-Sent Events (SSE) across DropVault feeds."""

    def __init__(self, max_connections: int = MAX_SSE_CONNECTIONS) -> None:
        self._channels: dict[str, set[asyncio.Queue[str | None]]] = {}
        self._active: set[asyncio.Queue[str | None]] = set()
        self._max_connections = max_connections

    @property
    def active_connections(self) -> int:
        return len(self._active)

    def can_accept(self) -> bool:
        return len(self._active) < self._max_connections

    def subscribe(self, channels: list[str]) -> asyncio.Queue[str | None]:
        q: asyncio.Queue[str | None] = asyncio.Queue(maxsize=100)
        self._active.add(q)
        for ch in channels:
            self._channels.setdefault(ch, set()).add(q)
        return q

    def unsubscribe(self, channels: list[str], q: asyncio.Queue[str | None]) -> None:
        self._active.discard(q)
        for ch in channels:
            subs = self._channels.get(ch)
            if subs:
                subs.discard(q)
                if not subs:
                    del self._channels[ch]

    def publish(self, channel: str, event_type: str, data: dict[str, Any] | None = None) -> None:
        subs = self._channels.get(channel)
        if not subs:
            return
        payload = json.dumps(data or {}, default=str)
        frame = f"event: {event_type}\ndata: {payload}\n\n"
        for q in list(subs):
            try:
                q.put_nowait(frame)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(frame)
                except Exception:
                    pass

    def close_all(self) -> None:
        """Signal all active SSE subscribers to exit cleanly on server shutdown."""
        for q in list(self._active):
            try:
                q.put_nowait(None)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(None)
                except Exception:
                    pass
        self._active.clear()
        self._channels.clear()


realtime_hub = RealtimeHub()
