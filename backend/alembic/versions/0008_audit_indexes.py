"""add missing indexes on item_views, item_reactions, and item_comments

Revision ID: 0008_audit_indexes
Revises: 0007_item_views
Create Date: 2026-12-25
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0008_audit_indexes"
down_revision: Union[str, None] = "0007_item_views"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index("ix_item_views_user_id", "item_views", ["user_id"])
    op.create_index("ix_item_views_guest_viewer_id", "item_views", ["guest_viewer_id"])
    op.create_index("ix_item_reactions_user_id", "item_reactions", ["user_id"])
    op.create_index("ix_item_comments_user_id", "item_comments", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_item_comments_user_id", table_name="item_comments")
    op.drop_index("ix_item_reactions_user_id", table_name="item_reactions")
    op.drop_index("ix_item_views_guest_viewer_id", table_name="item_views")
    op.drop_index("ix_item_views_user_id", table_name="item_views")
