import os
os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./test_dropvault_sec.db")
os.environ.setdefault("ENVIRONMENT", "test")

from datetime import datetime, timedelta, timezone
from unittest.mock import patch
import uuid

import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import update

from app.core.database import AsyncSessionLocal, Base, engine
from app.core.rate_limit import limiter
from app.core.security import verify_password
from app.main import app
from app.models.models import Item, User
from app.services import opengraph


@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    limiter.reset()
    limiter.force_enabled = False
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield
    limiter.force_enabled = False
    limiter.reset()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    if os.path.exists("test_dropvault_sec.db"):
        os.remove("test_dropvault_sec.db")


async def _register(client: AsyncClient, email: str, username: str, password: str = "password123") -> tuple[str, dict]:
    r = await client.post(
        "/api/auth/register",
        json={"email": email, "username": username, "password": password},
    )
    assert r.status_code == 201
    token = r.json()["access_token"]
    return r.json()["user"]["id"], {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_health_and_security_headers():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # /health must not depend on DB
        r = await client.get("/health")
        assert r.status_code == 200
        assert r.json() == {"status": "ok"}
        assert r.headers.get("x-content-type-options") == "nosniff"
        assert r.headers.get("x-frame-options") == "DENY"
        assert r.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

        # /health/ready checks DB
        r = await client.get("/health/ready")
        assert r.status_code == 200
        assert r.json()["database"] == "connected"

        # Cache-Control rules
        r = await client.get("/api/push/vapid-public-key")
        assert r.status_code == 200
        assert r.headers.get("cache-control") == "public, max-age=3600"

        r = await client.get("/api/auth/me")
        assert r.status_code == 401
        assert r.headers.get("cache-control") == "no-store"


@pytest.mark.asyncio
async def test_verify_password_handles_corrupted_hash():
    assert verify_password("secret", "not-a-valid-argon2-hash") is False
    assert verify_password("secret", "") is False


@pytest.mark.asyncio
async def test_opengraph_ssrf_guards():
    for bad_url in (
        "http://127.0.0.1/admin",
        "http://localhost:8000/health",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::ffff:127.0.0.1]/secret",
        "http://0.0.0.0/",
        "file:///etc/passwd",
        "javascript:alert(1)",
    ):
        assert await opengraph._is_safe_public_url_async(bad_url) is False

    # Public redirect pointing to loopback must be blocked on the second hop
    class FakeStreamResp:
        def __init__(self, status_code: int, headers: dict[str, str]):
            self.status_code = status_code
            self.headers = headers
            self.encoding = "utf-8"

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aiter_bytes(self):
            yield b"<html><title>SECRET</title></html>"

    calls: list[str] = []

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method: str, url: str):
            calls.append(url)
            return FakeStreamResp(302, {"location": "http://127.0.0.1/internal"})

    with patch.object(opengraph, "_is_public_ip", return_value=True) as mock_ip:
        # Allow public domain first, then block loopback on redirect
        async def safe_check(url: str) -> bool:
            return "127.0.0.1" not in url

        with patch.object(opengraph, "_is_safe_public_url_async", side_effect=safe_check):
            with patch.object(httpx, "AsyncClient", FakeClient):
                og = await opengraph.fetch_opengraph("https://example.com/start")
                assert og.title is None
                assert calls == ["https://example.com/start"]
        assert mock_ip is not None


@pytest.mark.asyncio
async def test_file_key_idor_link_xss_and_validation():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        alice_id, alice_h = await _register(client, "alice@example.com", "alice")
        bob_id, bob_h = await _register(client, "bob@example.com", "bob")

        # Cross-tenant file_key rejected
        r = await client.post(
            "/api/items",
            headers=bob_h,
            json={
                "type": "file",
                "file_key": f"users/{alice_id}/secret.pdf",
                "file_name": "secret.pdf",
                "file_mime": "application/pdf",
                "file_size": 100,
            },
        )
        assert r.status_code == 403

        # Path traversal rejected
        r = await client.post(
            "/api/items",
            headers=bob_h,
            json={
                "type": "file",
                "file_key": f"users/{bob_id}/../{alice_id}/secret.pdf",
                "file_name": "secret.pdf",
                "file_mime": "application/pdf",
                "file_size": 100,
            },
        )
        assert r.status_code == 403

        # Guest file_key outside groups/<id>/guest rejected
        r = await client.post("/api/groups", headers=alice_h, json={"name": "Pub", "visibility": "public_drop"})
        assert r.status_code == 201
        grp_id = r.json()["id"]
        pub_token = r.json()["public_token"]

        r = await client.post(
            f"/api/public/groups/{pub_token}/items",
            json={
                "type": "file",
                "file_key": f"users/{alice_id}/steal.pdf",
                "file_name": "steal.pdf",
                "file_mime": "application/pdf",
                "file_size": 50,
            },
        )
        assert r.status_code == 403

        # Link XSS rejected
        r = await client.post(
            "/api/items",
            headers=alice_h,
            json={"type": "link", "content": "javascript:alert(1)"},
        )
        assert r.status_code == 400

        # Blank group name rejected (422)
        r = await client.post("/api/groups", headers=alice_h, json={"name": "   "})
        assert r.status_code == 422

        # Invalid collection color rejected (422)
        r = await client.post("/api/collections", headers=alice_h, json={"name": "BadColor", "color": "red;url(x)"})
        assert r.status_code == 422

        # Delete group reclaims owner storage_used_bytes
        r = await client.post(
            "/api/items",
            headers=alice_h,
            json={
                "type": "file",
                "group_id": grp_id,
                "file_key": f"groups/{grp_id}/big.bin",
                "file_name": "big.bin",
                "file_mime": "application/octet-stream",
                "file_size": 4096,
            },
        )
        assert r.status_code == 201
        me_before = (await client.get("/api/auth/me", headers=alice_h)).json()["storage_used_bytes"]
        assert me_before == 4096

        r = await client.delete(f"/api/groups/{grp_id}", headers=alice_h)
        assert r.status_code == 204
        me_after = (await client.get("/api/auth/me", headers=alice_h)).json()["storage_used_bytes"]
        assert me_after == 0


@pytest.mark.asyncio
async def test_protected_search_isolation_and_expiration():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        _, alice_h = await _register(client, "alice@example.com", "alice")

        # Protected view-once item must NOT leak content via ?q=
        r = await client.post(
            "/api/items",
            headers=alice_h,
            json={
                "type": "text",
                "title": "Hidden Note",
                "content": "SUPER_SECRET_TOKEN_XYZ",
                "view_once": True,
            },
        )
        assert r.status_code == 201
        r_search = await client.get("/api/items?scope=personal&q=SUPER_SECRET_TOKEN_XYZ", headers=alice_h)
        assert r_search.status_code == 200
        assert r_search.json() == []

        # Searching by non-secret title still works
        r_title = await client.get("/api/items?scope=personal&q=Hidden+Note", headers=alice_h)
        assert r_title.status_code == 200
        assert len(r_title.json()) == 1

        # Expired item reveal returns 404
        r = await client.post(
            "/api/items",
            headers=alice_h,
            json={"type": "text", "content": "expires soon", "expires_in_minutes": 10},
        )
        exp_id = r.json()["id"]
        async with AsyncSessionLocal() as s:
            await s.execute(
                update(Item)
                .where(Item.id == uuid.UUID(exp_id))
                .values(expires_at=datetime.now(timezone.utc) - timedelta(minutes=5))
            )
            await s.commit()

        r_rev = await client.post(f"/api/items/{exp_id}/reveal", headers=alice_h)
        assert r_rev.status_code == 404


@pytest.mark.asyncio
async def test_batched_endpoints_and_rate_limit():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        _, alice_h = await _register(client, "alice@example.com", "alice")
        bob_id, bob_h = await _register(client, "bob@example.com", "bob")

        # Create 2 groups and add items
        g1 = (await client.post("/api/groups", headers=alice_h, json={"name": "G1"})).json()
        g2 = (await client.post("/api/groups", headers=alice_h, json={"name": "G2"})).json()
        await client.post("/api/groups/join/" + g1["invite_token"], headers=bob_h)

        item_g1 = (
            await client.post(
                "/api/items",
                headers=alice_h,
                json={"type": "text", "group_id": g1["id"], "content": "shared"},
            )
        ).json()

        # Batched list_groups counts
        groups = (await client.get("/api/groups", headers=alice_h)).json()
        by_id = {g["id"]: g for g in groups}
        assert by_id[g1["id"]]["member_count"] == 2
        assert by_id[g1["id"]]["item_count"] == 1
        assert by_id[g2["id"]]["member_count"] == 1
        assert by_id[g2["id"]]["item_count"] == 0

        # Bob favorites & saves to collection, then is removed from G1
        await client.post(f"/api/favorites/{item_g1['id']}", headers=bob_h)
        coll = (await client.post("/api/collections", headers=bob_h, json={"name": "Study"})).json()
        await client.post(f"/api/collections/{coll['id']}/items/{item_g1['id']}", headers=bob_h)
        assert (await client.get("/api/collections", headers=bob_h)).json()[0]["item_count"] == 1
        assert len((await client.get("/api/favorites", headers=bob_h)).json()) == 1
        assert len((await client.get(f"/api/collections/{coll['id']}/items", headers=bob_h)).json()) == 1

        # Remove Bob -> favorites and collection items no longer expose G1 item
        await client.delete(f"/api/groups/{g1['id']}/members/{bob_id}", headers=alice_h)
        assert (await client.get("/api/favorites", headers=bob_h)).json() == []
        assert (await client.get(f"/api/collections/{coll['id']}/items", headers=bob_h)).json() == []

        # Verify rate limiter triggers 429 on /api/auth/login when enabled
        limiter.reset()
        limiter.force_enabled = True
        statuses = []
        for _ in range(21):
            r = await client.post("/api/auth/login", json={"login": "nobody", "password": "wrong"})
            statuses.append(r.status_code)
        assert 429 in statuses


@pytest.mark.asyncio
async def test_presign_signs_content_length_and_free_tier_quotas():
    from app.services import storage

    # 1. Verify boto3 generate_presigned_url receives exact ContentLength
    captured: dict = {}

    class FakeS3:
        def generate_presigned_url(self, op, Params, ExpiresIn):
            captured["op"] = op
            captured["params"] = Params
            captured["expires_in"] = ExpiresIn
            return "https://r2.example/signed"

    with patch.object(storage, "_get_s3_client", return_value=FakeS3()):
        url = storage.create_presigned_upload_url("users/u/file.bin", "application/octet-stream", content_length=12345)
        assert url == "https://r2.example/signed"
        assert captured["op"] == "put_object"
        assert captured["params"]["ContentLength"] == 12345
        assert captured["params"]["ContentType"] == "application/octet-stream"

    # 2. Global 2.5 GB cap -> 507 on user presign & create, guest presign & create
    #    Guest group 100 MB cap -> 413, and guest file defaults to expiration.
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        alice_id, alice_h = await _register(client, "alice@example.com", "alice")
        g = (await client.post("/api/groups", headers=alice_h, json={"name": "Pub", "visibility": "public_drop"})).json()
        grp_id = g["id"]
        pub_token = g["public_token"]

        # Guest file drop gets default TTL
        guest_item = await client.post(
            f"/api/public/groups/{pub_token}/items",
            json={
                "type": "file",
                "file_key": f"groups/{grp_id}/guest/demo.bin",
                "file_name": "demo.bin",
                "file_mime": "application/octet-stream",
                "file_size": 1000,
            },
        )
        assert guest_item.status_code == 201
        assert guest_item.json()["expires_at"] is not None

        # Exceed guest per-group 100 MB quota -> 413
        with patch("app.routers.public.get_group_guest_storage_used_bytes", return_value=99_000_000):
            r = await client.post(
                f"/api/public/groups/{pub_token}/presign-upload",
                json={"file_name": "big.bin", "file_mime": "application/octet-stream", "file_size": 2_000_000},
            )
            assert r.status_code == 413

        # Exceed global 2.5 GB quota -> 507 on both user and guest
        with patch("app.routers.items.get_global_storage_used_bytes", return_value=2_499_999_000):
            r_user_pre = await client.post(
                "/api/storage/presign-upload",
                headers=alice_h,
                json={"file_name": "a.bin", "file_mime": "application/octet-stream", "file_size": 2000},
            )
            assert r_user_pre.status_code == 507

        with patch("app.routers.public.get_global_storage_used_bytes", return_value=2_499_999_000):
            r_guest_pre = await client.post(
                f"/api/public/groups/{pub_token}/presign-upload",
                json={"file_name": "a.bin", "file_mime": "application/octet-stream", "file_size": 2000},
            )
            assert r_guest_pre.status_code == 507

        # 3. head_object_size_async oversize / quota breach deletes R2 object and rejects
        deleted_keys: list[str] = []

        async def fake_delete(k: str):
            deleted_keys.append(k)

        with (
            patch("app.routers.items.is_s3_configured", return_value=True),
            patch("app.routers.items.head_object_size_async", return_value=200_000_000),
            patch("app.routers.items.delete_object_async", side_effect=fake_delete),
        ):
            r_over = await client.post(
                "/api/items",
                headers=alice_h,
                json={
                    "type": "file",
                    "file_key": f"users/{alice_id}/spoofed.bin",
                    "file_name": "spoofed.bin",
                    "file_mime": "application/octet-stream",
                    "file_size": 100,
                },
            )
            assert r_over.status_code == 413
            assert deleted_keys == [f"users/{alice_id}/spoofed.bin"]

        deleted_keys.clear()
        with (
            patch("app.routers.items.is_s3_configured", return_value=True),
            patch("app.routers.items.head_object_size_async", return_value=5000),
            patch("app.routers.items.get_global_storage_used_bytes", return_value=2_499_999_000),
            patch("app.routers.items.delete_object_async", side_effect=fake_delete),
        ):
            r_507 = await client.post(
                "/api/items",
                headers=alice_h,
                json={
                    "type": "file",
                    "file_key": f"users/{alice_id}/over.bin",
                    "file_name": "over.bin",
                    "file_mime": "application/octet-stream",
                    "file_size": 100,
                },
            )
            assert r_507.status_code == 507
            assert deleted_keys == [f"users/{alice_id}/over.bin"]
