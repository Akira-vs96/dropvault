"""power features: group pin, allow_download, item pin, max_views, reactions, comments, push

Revision ID: 0005_power_features
Revises: 0004_collections_and_allow_save
Create Date: 2026-12-07
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0005_power_features"
down_revision: Union[str, None] = "0004_collections_and_allow_save"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("groups", sa.Column("allow_download", sa.Boolean(), nullable=False, server_default="true"))
    op.add_column("groups", sa.Column("pin_hash", sa.String(length=255), nullable=True))

    op.add_column("items", sa.Column("pin_hash", sa.String(length=255), nullable=True))
    op.add_column("items", sa.Column("max_views", sa.Integer(), nullable=True))
    op.add_column("items", sa.Column("view_count", sa.Integer(), nullable=False, server_default="0"))

    op.create_table(
        "item_reactions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("item_id", sa.Uuid(as_uuid=True), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("emoji", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("item_id", "user_id", "emoji", name="uq_item_reaction"),
    )
    op.create_index("ix_item_reactions_item_id", "item_reactions", ["item_id"])

    op.create_table(
        "item_comments",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("item_id", sa.Uuid(as_uuid=True), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("guest_author_name", sa.String(length=64), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_item_comments_item_created", "item_comments", ["item_id", "created_at"])

    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False, unique=True),
        sa.Column("p256dh", sa.String(length=255), nullable=False),
        sa.Column("auth", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_push_subscriptions_user_id", "push_subscriptions", ["user_id"])


def downgrade() -> None:
    op.drop_table("push_subscriptions")
    op.drop_table("item_comments")
    op.drop_table("item_reactions")
    op.drop_column("items", "view_count")
    op.drop_column("items", "max_views")
    op.drop_column("items", "pin_hash")
    op.drop_column("groups", "pin_hash")
    op.drop_column("groups", "allow_download")
