"""add item_views table for per-user view-once tracking

Revision ID: 0007_item_views
Revises: 0006_view_once_timer
Create Date: 2026-12-08
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0007_item_views"
down_revision: Union[str, None] = "0006_view_once_timer"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "item_views",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("item_id", sa.Uuid(as_uuid=True), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("guest_viewer_id", sa.String(length=64), nullable=True),
        sa.Column("view_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_viewed_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("item_id", "user_id", name="uq_item_views_item_user"),
        sa.UniqueConstraint("item_id", "guest_viewer_id", name="uq_item_views_item_guest"),
    )
    op.create_index("ix_item_views_item_id", "item_views", ["item_id"])


def downgrade() -> None:
    op.drop_index("ix_item_views_item_id", table_name="item_views")
    op.drop_table("item_views")
