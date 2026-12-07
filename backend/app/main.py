from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import get_settings
from app.routers import auth, collections, favorites, groups, health, interactions, items, public, push, realtime

settings = get_settings()

app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    description="Cross-platform instant content drop & sync API for DropVault",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list if "*" not in settings.cors_origins_list else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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
