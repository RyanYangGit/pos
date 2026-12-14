"""add buy-N-get-M promo to products

Revision ID: f6g7h8i9j0k1
Revises: e5f6g7h8i9j0
Create Date: 2026-12-14

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f6g7h8i9j0k1"
down_revision: Union[str, None] = "e5f6g7h8i9j0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("products", sa.Column("promo_buy", sa.Integer, nullable=True))
    op.add_column("products", sa.Column("promo_free", sa.Integer, nullable=True))


def downgrade() -> None:
    op.drop_column("products", "promo_free")
    op.drop_column("products", "promo_buy")
