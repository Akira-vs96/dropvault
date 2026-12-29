from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    APP_NAME: str = "DropVault API"
    ENVIRONMENT: str = "development"
    DATABASE_URL: str = "sqlite+aiosqlite:///./dropvault_dev.db"

    JWT_SECRET_KEY: str = "dev-secret-change-in-production-min-32-chars"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    JWT_REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    S3_ENDPOINT_URL: str = ""
    S3_REGION: str = "auto"
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_BUCKET_NAME: str = "dropvault-files"
    PRESIGNED_EXPIRE_SECONDS: int = 900

    CORS_ORIGINS: str = "http://localhost:3000,http://localhost:8081"
    MAX_FILE_SIZE_BYTES: int = 104857600  # 100 MB
    GUEST_MAX_FILE_SIZE_BYTES: int = 26214400  # 25 MB
    DEFAULT_STORAGE_QUOTA_BYTES: int = 524288000  # 500 MB per user
    GLOBAL_STORAGE_QUOTA_BYTES: int = 2_500_000_000  # 2.5 GB decimal hard cap for dropvault-files
    GUEST_GROUP_STORAGE_QUOTA_BYTES: int = 100_000_000  # 100 MB per public_drop group for guests
    GUEST_DEFAULT_EXPIRE_MINUTES: int = 10_080  # 7 days default TTL for guest file drops

    VAPID_PUBLIC_KEY: str = ""
    VAPID_PRIVATE_KEY: str = ""
    VAPID_SUBJECT: str = "mailto:admin@dropvault.app"

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def async_database_url(self) -> str:
        url = self.DATABASE_URL
        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+asyncpg://", 1)
        elif url.startswith("postgresql://") and "+asyncpg" not in url:
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
        # asyncpg expects ssl=require instead of sslmode=require
        if "sslmode=" in url:
            url = url.replace("sslmode=require", "ssl=require").replace("&channel_binding=require", "")
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
