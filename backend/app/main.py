from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import get_settings
from app.core.database import engine
from app.routers import auth, collections, favorites, groups, health, interactions, items, public, push, realtime
from app.services.realtime import realtime_hub

logger = logging.getLogger(__name__)
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.ENVIRONMENT.lower() == "production" and settings.JWT_SECRET_KEY.startswith("dev-secret"):
        logger.warning("SECURITY WARNING: JWT_SECRET_KEY is using the default dev secret in production!")
    yield
    realtime_hub.close_all()
    await engine.dispose()


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    description="Cross-platform instant content drop & sync API for DropVault",
    lifespan=lifespan,
)

cors_origins = settings.cors_origins_list
allow_all = "*" in cors_origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all else cors_origins,
    allow_credentials=not allow_all,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_and_cache_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(self), geolocation=()")

    path = request.url.path
    content_type = response.headers.get("content-type", "")
    if path == "/api/push/vapid-public-key":
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    elif path.startswith("/api/") and "text/event-stream" not in content_type:
        response.headers.setdefault("Cache-Control", "no-store")
    return response


app.include_router(health.router)
app.include_router(auth.router)
app.include_router(items.router)
app.include_router(favorites.router)
app.include_router(collections.router)
app.include_router(groups.router)
app.include_router(public.router)
app.include_router(interactions.router)
app.include_router(realtime.router)
app.include_router(push.router)


@app.get("/")
async def root():
    return {"name": settings.APP_NAME, "docs": "/docs", "health": "/health"}
