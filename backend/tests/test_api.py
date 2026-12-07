import os
os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./test_dropvault.db"

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from app.core.database import Base, engine
from app.main import app


@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    if os.path.exists("test_dropvault.db"):
        os.remove("test_dropvault.db")


@pytest.mark.asyncio
async def test_full_dropvault_flows():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Health
        r = await client.get("/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        # 2. Register Alice & Bob
        r = await client.post("/api/auth/register", json={
            "email": "alice@example.com",
            "username": "alice",
            "password": "password123",
            "display_name": "Alice",
        })
        assert r.status_code == 201
        alice_token = r.json()["access_token"]
        alice_headers = {"Authorization": f"Bearer {alice_token}"}

        r = await client.post("/api/auth/register", json={
            "email": "bob@example.com",
            "username": "bob",
            "password": "password123",
        })
        assert r.status_code == 201
        bob_headers = {"Authorization": f"Bearer {r.json()['access_token']}"}

        # 3. Personal text & file presign + favorite
        r = await client.post("/api/items", headers=alice_headers, json={
            "type": "text",
            "title": "API Key Note",
            "content": "hello world",
            "tags": ["notes", "dev"],
            "is_pinned": True,
        })
        assert r.status_code == 201
        item_id = r.json()["id"]

        r = await client.post("/api/storage/presign-upload", headers=alice_headers, json={
            "file_name": "deck.pdf",
            "file_mime": "application/pdf",
            "file_size": 2048,
        })
        assert r.status_code == 200
        fkey = r.json()["file_key"]

        r = await client.post("/api/items", headers=alice_headers, json={
            "type": "file",
            "file_key": fkey,
            "file_name": "deck.pdf",
            "file_mime": "application/pdf",
            "file_size": 2048,
        })
        assert r.status_code == 201
        file_item_id = r.json()["id"]

        r = await client.get(f"/api/items/{file_item_id}/download-url", headers=alice_headers)
        assert r.status_code == 200
        assert "download_url" in r.json()

        r = await client.post(f"/api/favorites/{item_id}", headers=alice_headers)
        assert r.status_code == 201
        r = await client.get("/api/favorites", headers=alice_headers)
        assert len(r.json()) == 1

        # 4. Private group blocks guest & non-member Bob
        r = await client.post("/api/groups", headers=alice_headers, json={
            "name": "Secret Team",
            "visibility": "private",
        })
        assert r.status_code == 201
        grp = r.json()
        grp_id = grp["id"]
        pub_tok = grp["public_token"]
        inv_tok = grp["invite_token"]

        r = await client.get(f"/api/public/groups/{pub_tok}")
        assert r.status_code == 404  # private group hidden from guests!

        r = await client.get(f"/api/items?scope=group&group_id={grp_id}", headers=bob_headers)
        assert r.status_code == 403

        # 5. Switch to public_view -> guest can read, cannot drop
        r = await client.patch(f"/api/groups/{grp_id}", headers=alice_headers, json={"visibility": "public_view"})
        assert r.status_code == 200

        r = await client.get(f"/api/public/groups/{pub_tok}")
        assert r.status_code == 200
        assert r.json()["visibility"] == "public_view"

        r = await client.post(f"/api/public/groups/{pub_tok}/items", json={
            "type": "text",
            "content": "guest try",
        })
        assert r.status_code == 403

        # 6. Switch to public_drop -> unregistered guest CAN drop text & presign file!
        r = await client.patch(f"/api/groups/{grp_id}", headers=alice_headers, json={"visibility": "public_drop"})
        assert r.status_code == 200

        r = await client.post(f"/api/public/groups/{pub_tok}/items", json={
            "type": "text",
            "content": "Guest dropped feedback!",
            "guest_author_name": "Client Alex",
        })
        assert r.status_code == 201
        assert r.json()["guest_author_name"] == "Client Alex"

        # 7. Bob joins via invite_token and can favorite group item
        r = await client.post(f"/api/groups/join/{inv_tok}", headers=bob_headers)
        assert r.status_code == 200
        r = await client.get(f"/api/items?scope=group&group_id={grp_id}", headers=bob_headers)
        assert r.status_code == 200
        assert len(r.json()) == 1
        g_item_id = r.json()[0]["id"]

        r = await client.post(f"/api/favorites/{g_item_id}", headers=bob_headers)
        assert r.status_code == 201

        # 8. Auto-delete (expires_in_minutes) & Bulk delete
        r = await client.post("/api/items", headers=alice_headers, json={
            "type": "text",
            "content": "Expiring secret",
            "expires_in_minutes": 15,
        })
        assert r.status_code == 201
        exp_id = r.json()["id"]
        assert r.json()["expires_at"] is not None

        # Force expiration in DB and verify purge_expired_items removes it on list
        from datetime import datetime, timedelta, timezone
        from sqlalchemy import update
        from app.core.database import AsyncSessionLocal
        from app.models.models import Item
        import uuid as _uuid

        async with AsyncSessionLocal() as s:
            await s.execute(
                update(Item).where(Item.id == _uuid.UUID(exp_id)).values(expires_at=datetime.now(timezone.utc) - timedelta(minutes=1))
            )
            await s.commit()

        r = await client.get("/api/items?scope=personal", headers=alice_headers)
        assert r.status_code == 200
        ids = [it["id"] for it in r.json()]
        assert exp_id not in ids

        # Bulk delete remaining Alice items
        r = await client.post("/api/items/bulk-delete", headers=alice_headers, json={"item_ids": [item_id, file_item_id]})
        assert r.status_code == 200
        assert r.json()["deleted"] == 2

        # 9. View-once (burn-after-reading) flow
        r = await client.post("/api/items", headers=alice_headers, json={
            "type": "text",
            "title": "One-time code",
            "content": "SECRET_999",
            "view_once": True,
        })
        assert r.status_code == 201
        vo_id = r.json()["id"]

        # Masked in feed
        r = await client.get("/api/items?scope=personal", headers=alice_headers)
        vo_row = next(it for it in r.json() if it["id"] == vo_id)
        assert vo_row["view_once"] is True
        assert vo_row["content"] is None

        # First reveal returns secret and burns
        r = await client.post(f"/api/items/{vo_id}/reveal", headers=alice_headers)
        assert r.status_code == 200
        assert r.json()["content"] == "SECRET_999"
        assert r.json()["burned"] is True

        # Second reveal returns 404
        r = await client.post(f"/api/items/{vo_id}/reveal", headers=alice_headers)
        assert r.status_code == 404

        # 10. Named Collections & group allow_save permission
        r = await client.post("/api/collections", headers=bob_headers, json={"name": "Экзамены", "color": "#10B981"})
        assert r.status_code == 201
        coll_id = r.json()["id"]

        # Group has allow_save=True -> Bob can save group item to collection
        r = await client.post(f"/api/collections/{coll_id}/items/{g_item_id}", headers=bob_headers)
        assert r.status_code == 201
        r = await client.get(f"/api/collections/{coll_id}/items", headers=bob_headers)
        assert r.status_code == 200 and len(r.json()) == 1

        # Alice disables allow_save -> Bob gets 403 when trying to save
        r = await client.patch(f"/api/groups/{grp_id}", headers=alice_headers, json={"allow_save": False})
        assert r.status_code == 200
        r = await client.post(f"/api/collections/{coll_id}/items/{g_item_id}", headers=bob_headers)
        assert r.status_code == 403
