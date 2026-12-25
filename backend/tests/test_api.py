import os
os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./test_dropvault.db"
os.environ["ENVIRONMENT"] = "test"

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
        assert vo_row["view_once_duration_sec"] is None
        assert vo_row["view_once_after_audio"] is False
        assert vo_row["content"] is None

        # First reveal returns secret and burns
        r = await client.post(f"/api/items/{vo_id}/reveal", headers=alice_headers)
        assert r.status_code == 200
        assert r.json()["content"] == "SECRET_999"
        assert r.json()["burned"] is True
        assert r.json()["view_once"] is True
        assert r.json()["view_once_duration_sec"] is None
        assert r.json()["view_once_after_audio"] is False

        # Second reveal returns 404
        r = await client.post(f"/api/items/{vo_id}/reveal", headers=alice_headers)
        assert r.status_code == 404

        # 9b. Timed view-once (15s) & after-audio view-once & max 180s validation
        r = await client.post("/api/items", headers=alice_headers, json={
            "type": "text",
            "title": "Bad timer",
            "content": "too long",
            "view_once": True,
            "view_once_duration_sec": 181,
        })
        assert r.status_code == 422

        r = await client.post("/api/items", headers=alice_headers, json={
            "type": "text",
            "title": "Timed 15s",
            "content": "TIMED_SECRET",
            "view_once": True,
            "view_once_duration_sec": 15,
            "view_once_after_audio": True,
        })
        assert r.status_code == 201
        vo_timed_id = r.json()["id"]
        assert r.json()["view_once_duration_sec"] == 15
        assert r.json()["view_once_after_audio"] is True

        r = await client.post(f"/api/items/{vo_timed_id}/reveal", headers=alice_headers)
        assert r.status_code == 200
        assert r.json()["view_once"] is True
        assert r.json()["view_once_duration_sec"] == 15
        assert r.json()["view_once_after_audio"] is True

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

        # 11. allow_download=False, Item PIN + max_views=2, Group PIN, Reactions, Comments
        r = await client.patch(
            f"/api/groups/{grp_id}",
            headers=alice_headers,
            json={"allow_download": False, "pin": "4321"},
        )
        assert r.status_code == 200
        assert r.json()["allow_download"] is False
        assert r.json()["has_pin"] is True

        # Public group now requires X-Group-Pin
        r = await client.get(f"/api/public/groups/{pub_tok}")
        assert r.status_code == 403 and r.json()["detail"] == "PIN_REQUIRED"
        r = await client.get(f"/api/public/groups/{pub_tok}", headers={"X-Group-Pin": "9999"})
        assert r.status_code == 403 and r.json()["detail"] == "INVALID_PIN"
        r = await client.get(f"/api/public/groups/{pub_tok}", headers={"X-Group-Pin": "4321"})
        assert r.status_code == 200 and r.json()["allow_download"] is False

        # allow_download=False blocks attachment download-url, allows inline preview
        r = await client.post(
            "/api/items",
            headers=alice_headers,
            json={
                "type": "file",
                "scope": "group",
                "group_id": grp_id,
                "file_key": f"groups/{grp_id}/doc.pdf",
                "file_name": "doc.pdf",
                "file_mime": "application/pdf",
                "file_size": 1024,
            },
        )
        assert r.status_code == 201
        g_file_id = r.json()["id"]
        assert r.json()["can_download"] is False
        r = await client.get(f"/api/items/{g_file_id}/download-url", headers=bob_headers)
        assert r.status_code == 403
        r = await client.get(f"/api/items/{g_file_id}/download-url?inline=true", headers=bob_headers)
        assert r.status_code == 200

        # Reactions toggle & Comments CRUD on g_item_id
        r = await client.post(f"/api/items/{g_item_id}/reactions", headers=bob_headers, json={"emoji": "👍"})
        assert r.status_code == 200 and r.json()[0]["count"] == 1 and r.json()[0]["reacted_by_me"] is True
        r = await client.post(f"/api/items/{g_item_id}/comments", headers=bob_headers, json={"body": "Нужный файл!"})
        assert r.status_code == 201
        comment_id = r.json()["id"]
        r = await client.get(f"/api/items/{g_item_id}/comments", headers=alice_headers)
        assert r.status_code == 200 and len(r.json()) == 1
        r = await client.delete(f"/api/items/{g_item_id}/comments/{comment_id}", headers=bob_headers)
        assert r.status_code == 204

        # Item with PIN & max_views=2
        r = await client.post(
            "/api/items",
            headers=alice_headers,
            json={"type": "text", "content": "LIMITED_SECRET", "pin": "7788", "max_views": 2},
        )
        assert r.status_code == 201
        mv_id = r.json()["id"]
        assert r.json()["has_pin"] is True
        assert r.json()["content"] is None
        assert r.json()["max_views"] == 2

        r = await client.post(f"/api/items/{mv_id}/reveal", headers=alice_headers)
        assert r.status_code == 403 and r.json()["detail"] == "PIN_REQUIRED"
        r = await client.post(f"/api/items/{mv_id}/reveal", headers=alice_headers, json={"pin": "0000"})
        assert r.status_code == 403 and r.json()["detail"] == "INVALID_PIN"

        r = await client.post(f"/api/items/{mv_id}/reveal", headers=alice_headers, json={"pin": "7788"})
        assert r.status_code == 200
        assert r.json()["content"] == "LIMITED_SECRET"
        assert r.json()["burned"] is False
        assert r.json()["remaining_views"] == 1

        r = await client.post(f"/api/items/{mv_id}/reveal", headers=alice_headers, json={"pin": "7788"})
        assert r.status_code == 200
        assert r.json()["burned"] is True
        assert r.json()["remaining_views"] == 0

        r = await client.post(f"/api/items/{mv_id}/reveal", headers=alice_headers, json={"pin": "7788"})
        assert r.status_code == 404

        # 12. Per-user view_once in group: author keeps access, burned only for viewer who opened it
        r = await client.post(
            "/api/items",
            headers=alice_headers,
            json={
                "type": "text",
                "group_id": grp_id,
                "title": "Group Secret",
                "content": "FOR_EACH_ONCE",
                "view_once": True,
                "view_once_duration_sec": 30,
            },
        )
        assert r.status_code == 201
        g_vo_id = r.json()["id"]
        assert r.json()["is_author"] is True

        # Author (Alice) can view repeatedly without burning
        for _ in range(2):
            r = await client.post(f"/api/items/{g_vo_id}/reveal", headers=alice_headers)
            assert r.status_code == 200
            assert r.json()["content"] == "FOR_EACH_ONCE"
            assert r.json()["burned"] is False

        # Bob sees it, reveals once -> burned for Bob only
        r = await client.get(f"/api/items?scope=group&group_id={grp_id}", headers=bob_headers)
        assert any(it["id"] == g_vo_id and it["is_author"] is False for it in r.json())

        r = await client.post(f"/api/items/{g_vo_id}/reveal", headers=bob_headers)
        assert r.status_code == 200
        assert r.json()["content"] == "FOR_EACH_ONCE"
        assert r.json()["burned"] is True
        assert r.json()["view_once_duration_sec"] == 30

        # Bob's second reveal returns 404 and item is gone from Bob's feed
        r = await client.post(f"/api/items/{g_vo_id}/reveal", headers=bob_headers)
        assert r.status_code == 404
        r = await client.get(f"/api/items?scope=group&group_id={grp_id}", headers=bob_headers)
        assert all(it["id"] != g_vo_id for it in r.json())

        # Alice (author) STILL sees it, can reveal it, and can delete it for everyone
        r = await client.get(f"/api/items?scope=group&group_id={grp_id}", headers=alice_headers)
        assert any(it["id"] == g_vo_id and it["view_count"] >= 1 for it in r.json())
        r = await client.post(f"/api/items/{g_vo_id}/reveal", headers=alice_headers)
        assert r.status_code == 200

        # Public group guest per-viewer tracking via X-Viewer-Id
        r = await client.patch(f"/api/groups/{grp_id}", headers=alice_headers, json={"visibility": "public_view"})
        assert r.status_code == 200
        pub_token = r.json()["public_token"]

        r = await client.post(
            f"/api/public/groups/{pub_token}/items/{g_vo_id}/reveal",
            headers={"X-Group-Pin": "4321", "X-Viewer-Id": "guest-alpha"},
        )
        assert r.status_code == 200 and r.json()["burned"] is True

        r = await client.post(
            f"/api/public/groups/{pub_token}/items/{g_vo_id}/reveal",
            headers={"X-Group-Pin": "4321", "X-Viewer-Id": "guest-alpha"},
        )
        assert r.status_code == 404

        # Another guest (guest-beta) can still see and open it once
        r = await client.get(
            f"/api/public/groups/{pub_token}",
            headers={"X-Group-Pin": "4321", "X-Viewer-Id": "guest-beta"},
        )
        assert any(it["id"] == g_vo_id for it in r.json()["items"])
        r = await client.post(
            f"/api/public/groups/{pub_token}/items/{g_vo_id}/reveal",
            headers={"X-Group-Pin": "4321", "X-Viewer-Id": "guest-beta"},
        )
        assert r.status_code == 200 and r.json()["burned"] is True

        # Author deletes it for everyone
        r = await client.delete(f"/api/items/{g_vo_id}", headers=alice_headers)
        assert r.status_code == 204
