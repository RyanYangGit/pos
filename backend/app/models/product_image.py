import uuid

from sqlalchemy import String, ForeignKey, BigInteger, LargeBinary
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ProductImage(Base):
    """Image bytes, kept out of `products` so listing products never loads them.

    Rows are never modified: replacing a picture creates a new id, so clients can cache by id forever.
    """

    __tablename__ = "product_images"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    product_id: Mapped[str] = mapped_column(String(36), ForeignKey("products.id", ondelete="CASCADE"), index=True)
    company_id: Mapped[str] = mapped_column(String(36))
    content_type: Mapped[str] = mapped_column(String(50))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[int] = mapped_column(BigInteger)
