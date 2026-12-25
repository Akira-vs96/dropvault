from collections import deque
import time
from fastapi import HTTPException, Request, status
from app.core.config import get_settings


class RateLimiter:
    """Bounded in-memory sliding-window rate limiter suitable for single-instance free tier."""

    def __init__(self, max_keys: int = 10_000) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._max_keys = max_keys
        self._last_cleanup = time.monotonic()
        self.force_enabled: bool = False

    def _cleanup(self, now: float, max_window: float = 300.0) -> None:
        if now - self._last_cleanup < 60.0 and len(self._hits) < self._max_keys:
            return
        self._last_cleanup = now
        cutoff = now - max_window
        stale_keys = [k for k, dq in self._hits.items() if not dq or dq[-1] < cutoff]
        for k in stale_keys:
            del self._hits[k]
        # Hard cap to avoid unbounded memory growth under IP spray
        if len(self._hits) >= self._max_keys:
            for k in list(self._hits.keys())[: len(self._hits) // 2]:
                del self._hits[k]

    def check(self, key: str, limit: int, window_seconds: int) -> None:
        now = time.monotonic()
        self._cleanup(now, max(300.0, float(window_seconds)))
        dq = self._hits.get(key)
        if dq is None:
            dq = deque()
            self._hits[key] = dq
        cutoff = now - window_seconds
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            retry_after = max(1, int(dq[0] + window_seconds - now))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests, please try again shortly",
                headers={"Retry-After": str(retry_after)},
            )
        dq.append(now)

    def reset(self) -> None:
        self._hits.clear()


limiter = RateLimiter()


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first[:64]
    return request.client.host if request.client else "unknown"


def rate_limit(bucket: str, limit: int, window_seconds: int):
    async def _dependency(request: Request) -> None:
        settings = get_settings()
        if settings.ENVIRONMENT.lower() == "test" and not limiter.force_enabled:
            return
        ip = get_client_ip(request)
        limiter.check(f"{bucket}:{ip}", limit=limit, window_seconds=window_seconds)

    return _dependency
