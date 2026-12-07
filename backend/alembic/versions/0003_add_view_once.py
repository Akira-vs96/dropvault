"""add item view_once

Revision ID: 0003_add_view_once
Revises: 0002_add_item_expires_at
Create Date: 2026-12-07
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0003_add_view_once"
down_revision: Union[str, None] = "0002_add_item_expires_at"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("items", sa.Column("view_once", sa.Boolean(), nullable=False, server_default="false"))


def downgrade() -> None:
    op.drop_column("items", "view_once")
