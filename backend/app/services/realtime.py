import asyncio
import json
from typing import Any


class RealtimeHub:
    """In-memory pub/sub hub for Server-Sent Events (SSE) across DropVault feeds."""

    def __init__(self) -> None:
        self._channels: dict[str, set[asyncio.Queue[str]]] = {}

    def subscribe(self, channels: list[str]) -> asyncio.Queue[str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=100)
        for ch in channels:
            if ch not in self._channels:
                self._channels[ch] = set()
            self._channels[ch].add(q)
        return q

    def unsubscribe(self, channels: list[str], q: asyncio.Queue[str]) -> None:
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


realtime_hub = RealtimeHub()
