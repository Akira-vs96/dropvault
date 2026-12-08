"""add view_once_duration_sec and view_once_after_audio to items

Revision ID: 0006_view_once_timer
Revises: 0005_power_features
Create Date: 2026-12-08
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0006_view_once_timer"
down_revision: Union[str, None] = "0005_power_features"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("items", sa.Column("view_once_duration_sec", sa.Integer(), nullable=True))
    op.add_column(
        "items",
        sa.Column("view_once_after_audio", sa.Boolean(), nullable=False, server_default="false"),
    )


def downgrade() -> None:
    op.drop_column("items", "view_once_after_audio")
    op.drop_column("items", "view_once_duration_sec")
