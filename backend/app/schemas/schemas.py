from datetime import datetime
from typing import Literal
import uuid
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


# ---------- Auth ----------
class UserRegisterRequest(BaseModel):
    email: EmailStr
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_.-]+$")
    password: str = Field(min_length=6, max_length=128)
    display_name: str | None = Field(default=None, max_length=64)


class UserLoginRequest(BaseModel):
    login: str = Field(min_length=1, description="Email or username")
    password: str = Field(min_length=1)


class RefreshRequest(BaseModel):
    refresh_token: str


class UserUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, max_length=64)


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    username: str
    display_name: str | None
    storage_used_bytes: int
    storage_quota_bytes: int
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserResponse


# ---------- Storage ----------
class PresignUploadRequest(BaseModel):
    file_name: str = Field(min_length=1, max_length=255)
    file_mime: str = Field(default="application/octet-stream", max_length=128)
    file_size: int = Field(gt=0)
    group_id: uuid.UUID | None = None


class GuestPresignUploadRequest(BaseModel):
    file_name: str = Field(min_length=1, max_length=255)
    file_mime: str = Field(default="application/octet-stream", max_length=128)
    file_size: int = Field(gt=0)


class PresignUploadResponse(BaseModel):
    upload_url: str
    file_key: str
    expires_in: int


class DownloadUrlResponse(BaseModel):
    download_url: str
    expires_in: int


# ---------- Items ----------
ItemType = Literal["text", "link", "file"]


class ItemCreateRequest(BaseModel):
    type: ItemType
    title: str | None = Field(default=None, max_length=255)
    content: str | None = Field(default=None, max_length=100_000)
    group_id: uuid.UUID | None = None
    file_key: str | None = Field(default=None, max_length=512)
    file_name: str | None = Field(default=None, max_length=255)
    file_mime: str | None = Field(default=None, max_length=128)
    file_size: int | None = Field(default=None, ge=1)
    tags: list[str] = Field(default_factory=list, max_length=20)
    is_pinned: bool = False
    view_once: bool = False
    view_once_duration_sec: int | None = Field(default=None, ge=1, le=180)
    view_once_after_audio: bool = False
    pin: str | None = Field(default=None, max_length=32)
    max_views: int | None = Field(default=None, ge=1, le=100)
    expires_in_minutes: int | None = Field(default=None, ge=1, le=43200)


class GuestItemCreateRequest(BaseModel):
    type: ItemType
    title: str | None = Field(default=None, max_length=255)
    content: str | None = Field(default=None, max_length=100_000)
    guest_author_name: str | None = Field(default="Guest", max_length=48)
    file_key: str | None = Field(default=None, max_length=512)
    file_name: str | None = Field(default=None, max_length=255)
    file_mime: str | None = Field(default=None, max_length=128)
    file_size: int | None = Field(default=None, ge=1)
    tags: list[str] = Field(default_factory=list, max_length=10)
    view_once: bool = False
    view_once_duration_sec: int | None = Field(default=None, ge=1, le=180)
    view_once_after_audio: bool = False
    pin: str | None = Field(default=None, max_length=32)
    max_views: int | None = Field(default=None, ge=1, le=100)
    expires_in_minutes: int | None = Field(default=None, ge=1, le=43200)


class ItemUpdateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    content: str | None = Field(default=None, max_length=100_000)
    tags: list[str] | None = Field(default=None, max_length=20)
    is_pinned: bool | None = None
    expires_in_minutes: int | None = Field(default=None, ge=1, le=43200)
    clear_expiration: bool = False


class BulkDeleteRequest(BaseModel):
    item_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)


class ReactionSummary(BaseModel):
    emoji: str
    count: int
    reacted_by_me: bool = False


class ReactionToggleRequest(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


class CommentCreateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=1000)
    guest_author_name: str | None = Field(default="Guest", max_length=48)

    @field_validator("body")
    @classmethod
    def body_not_blank(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Comment body cannot be blank")
        return stripped


class CommentResponse(BaseModel):
    id: uuid.UUID
    item_id: uuid.UUID
    author_name: str
    body: str
    can_delete: bool = False
    created_at: datetime


class RevealRequest(BaseModel):
    pin: str | None = Field(default=None, max_length=32)


class ItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID | None
    author_name: str | None = None
    guest_author_name: str | None
    group_id: uuid.UUID | None
    group_name: str | None = None
    type: str
    title: str | None
    content: str | None
    og_title: str | None
    og_description: str | None
    og_image: str | None
    og_favicon: str | None
    file_key: str | None
    file_name: str | None
    file_mime: str | None
    file_size: int | None
    tags: list[str]
    is_pinned: bool
    is_favorite: bool = False
    view_once: bool = False
    view_once_duration_sec: int | None = None
    view_once_after_audio: bool = False
    has_pin: bool = False
    max_views: int | None = None
    view_count: int = 0
    is_author: bool = False
    can_save: bool = True
    can_download: bool = True
    reactions: list[ReactionSummary] = Field(default_factory=list)
    comment_count: int = 0
    expires_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ItemRevealResponse(BaseModel):
    id: uuid.UUID
    type: str
    title: str | None
    content: str | None
    view_url: str | None = None
    file_name: str | None = None
    file_mime: str | None = None
    burned: bool = True
    view_once: bool = False
    view_once_duration_sec: int | None = None
    view_once_after_audio: bool = False
    remaining_views: int | None = None
    can_download: bool = True


# ---------- Groups ----------
GroupVisibility = Literal["private", "public_view", "public_drop"]
GroupRole = Literal["owner", "editor", "viewer"]
InviteRole = Literal["editor", "viewer"]


class GroupCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    visibility: GroupVisibility = "private"
    allow_save: bool = True
    allow_download: bool = True
    pin: str | None = Field(default=None, max_length=32)
    default_invite_role: InviteRole = "editor"

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Group name cannot be blank")
        return stripped


class GroupUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    visibility: GroupVisibility | None = None
    allow_save: bool | None = None
    allow_download: bool | None = None
    pin: str | None = Field(default=None, max_length=32)
    clear_pin: bool = False
    default_invite_role: InviteRole | None = None

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, v: str | None) -> str | None:
        if v is None:
            return v
        stripped = v.strip()
        if not stripped:
            raise ValueError("Group name cannot be blank")
        return stripped


class GroupMemberInviteRequest(BaseModel):
    identifier: str = Field(min_length=1, description="Username or email")
    role: InviteRole = "editor"


class GroupMemberRoleUpdateRequest(BaseModel):
    role: InviteRole


class GroupMemberResponse(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    username: str
    email: str
    display_name: str | None
    role: str
    joined_at: datetime


class GroupResponse(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    owner_id: uuid.UUID
    visibility: str
    allow_save: bool
    allow_download: bool = True
    has_pin: bool = False
    invite_token: str
    default_invite_role: str
    public_token: str
    my_role: str | None = None
    member_count: int = 0
    item_count: int = 0
    created_at: datetime
    updated_at: datetime


class PublicGroupResponse(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    visibility: str
    allow_download: bool = True
    has_pin: bool = False
    public_token: str
    items: list[ItemResponse]


# ---------- Collections (Named Favorites / Folders) ----------
class CollectionCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    color: str = Field(default="#6366F1", pattern=r"^#[0-9a-fA-F]{6}$")

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Collection name cannot be blank")
        return stripped


class CollectionUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, v: str | None) -> str | None:
        if v is None:
            return v
        stripped = v.strip()
        if not stripped:
            raise ValueError("Collection name cannot be blank")
        return stripped


class CollectionResponse(BaseModel):
    id: uuid.UUID
    name: str
    color: str
    item_count: int = 0
    created_at: datetime


# ---------- Web Push ----------
class PushSubscriptionRequest(BaseModel):
    endpoint: str = Field(min_length=1, max_length=2000)
    p256dh: str = Field(min_length=1, max_length=255)
    auth: str = Field(min_length=1, max_length=255)

    @field_validator("endpoint")
    @classmethod
    def endpoint_https(cls, v: str) -> str:
        if not v.startswith("https://"):
            raise ValueError("Push endpoint must use HTTPS")
        return v
