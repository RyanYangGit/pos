import uuid
import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.order import Order, OrderItem
from app.models.product import Product
from app.models.product_image import ProductImage
from app.models.user import User
from app.models.vendor import Vendor
from app.auth.jwt import get_current_user

router = APIRouter(prefix="/api/products", tags=["products"])

# The checkout page ranks products by units sold since this moment (2026-12-23 20:10 Taiwan time);
# earlier sales are left out on purpose.
SALES_RANK_SINCE_MS = 1798027800000


def resolve_company_id(current_user: User, company_id: Optional[str]) -> str:
    if current_user.role == "super_admin":
        if not company_id:
            raise HTTPException(status_code=400, detail="super_admin 需要指定 company_id")
        return company_id
    return current_user.company_id


class ProductCreate(BaseModel):
    name: str
    price: int
    stock: Optional[int] = None
    barcode: Optional[str] = None
    category_id: str
    vendor_id: Optional[str] = None
    promo_buy: Optional[int] = None
    promo_free: Optional[int] = None
    is_active: bool = True
    sort_order: int = 0
    company_id: Optional[str] = None


class ProductUpdate(BaseModel):
    name: Optional[str] = None
    price: Optional[int] = None
    stock: Optional[int] = None
    barcode: Optional[str] = None
    category_id: Optional[str] = None
    vendor_id: Optional[str] = None
    promo_buy: Optional[int] = None
    promo_free: Optional[int] = None
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None


class ProductResponse(BaseModel):
    id: str
    name: str
    price: int
    stock: Optional[int]
    barcode: Optional[str]
    category_id: str
    vendor_id: Optional[str] = None
    image_id: Optional[str] = None
    promo_buy: Optional[int] = None
    promo_free: Optional[int] = None
    is_active: bool
    sort_order: int
    company_id: str
    sold_count: int = 0  # only filled in by the product list


def _resp(r: Product, sold_count: int = 0) -> ProductResponse:
    return ProductResponse(
        id=r.id, name=r.name, price=r.price, stock=r.stock, barcode=r.barcode,
        category_id=r.category_id, vendor_id=r.vendor_id, image_id=r.image_id,
        promo_buy=r.promo_buy, promo_free=r.promo_free, is_active=r.is_active,
        sort_order=r.sort_order, company_id=r.exhibition_id, sold_count=sold_count,
    )


async def _check_vendor(db: AsyncSession, vendor_id: Optional[str], company_id: str) -> None:
    if vendor_id is None:
        return
    vendor = await db.get(Vendor, vendor_id)
    if not vendor or vendor.company_id != company_id:
        raise HTTPException(status_code=400, detail="廠商不存在")


def _check_promo(buy: Optional[int], free: Optional[int]) -> None:
    if buy is None and free is None:
        return
    if buy is None or free is None or not (1 <= buy <= 999 and 1 <= free <= 999):
        raise HTTPException(status_code=400, detail="買幾送幾都要填 1 以上的數字")


@router.get("", response_model=list[ProductResponse])
async def list_products(
    company_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cid = resolve_company_id(current_user, company_id)
    result = await db.execute(
        select(Product).where(Product.exhibition_id == cid).order_by(Product.sort_order)
    )
    rows = result.scalars().all()
    sold = await db.execute(
        select(OrderItem.product_id, func.sum(OrderItem.quantity))
        .join(Order, Order.id == OrderItem.order_id)
        .where(
            Order.exhibition_id == cid,
            Order.created_at >= SALES_RANK_SINCE_MS,
            Order.cancelled_at.is_(None),
        )
        .group_by(OrderItem.product_id)
    )
    sold_by_product = {product_id: int(count) for product_id, count in sold.all()}
    return [_resp(r, sold_by_product.get(r.id, 0)) for r in rows]


@router.post("", response_model=ProductResponse)
async def create_product(
    body: ProductCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cid = resolve_company_id(current_user, body.company_id)
    await _check_vendor(db, body.vendor_id, cid)
    _check_promo(body.promo_buy, body.promo_free)
    now = int(time.time() * 1000)
    prod = Product(
        id=str(uuid.uuid4()),
        exhibition_id=cid,
        category_id=body.category_id,
        vendor_id=body.vendor_id,
        name=body.name,
        price=body.price,
        stock=body.stock,
        barcode=body.barcode,
        promo_buy=body.promo_buy,
        promo_free=body.promo_free,
        is_active=body.is_active,
        sort_order=body.sort_order,
        created_at=now,
        updated_at=now,
    )
    db.add(prod)
    await db.commit()
    await db.refresh(prod)
    return _resp(prod)


@router.put("/{product_id}", response_model=ProductResponse)
async def update_product(
    product_id: str,
    body: ProductUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    prod = await db.get(Product, product_id)
    if not prod:
        raise HTTPException(status_code=404, detail="商品不存在")
    if current_user.role != "super_admin" and prod.exhibition_id != current_user.company_id:
        raise HTTPException(status_code=403, detail="權限不足")

    if body.name is not None and body.name != prod.name:
        if current_user.role == "cashier":
            raise HTTPException(status_code=403, detail="收銀員無法修改商品名稱")
        prod.name = body.name
    if body.price is not None: prod.price = body.price
    if body.stock is not None: prod.stock = body.stock
    if body.barcode is not None: prod.barcode = body.barcode
    if body.category_id is not None: prod.category_id = body.category_id
    if "vendor_id" in body.model_fields_set and body.vendor_id != prod.vendor_id:
        await _check_vendor(db, body.vendor_id, prod.exhibition_id)
        prod.vendor_id = body.vendor_id
    if body.model_fields_set & {"promo_buy", "promo_free"}:
        _check_promo(body.promo_buy, body.promo_free)
        prod.promo_buy, prod.promo_free = body.promo_buy, body.promo_free
    if body.is_active is not None: prod.is_active = body.is_active
    if body.sort_order is not None: prod.sort_order = body.sort_order
    prod.updated_at = int(time.time() * 1000)

    await db.commit()
    return _resp(prod)


@router.delete("/{product_id}")
async def delete_product(
    product_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role == "cashier":
        raise HTTPException(status_code=403, detail="收銀員無法刪除商品")
    prod = await db.get(Product, product_id)
    if not prod:
        raise HTTPException(status_code=404, detail="商品不存在")
    if current_user.role != "super_admin" and prod.exhibition_id != current_user.company_id:
        raise HTTPException(status_code=403, detail="權限不足")
    await db.delete(prod)
    await db.commit()
    return {"ok": True}


# --- Images ---
# Clients shrink pictures before uploading, so a large body is a mistake rather than a real photo.
MAX_IMAGE_BYTES = 1024 * 1024


def _sniff_image_type(data: bytes) -> Optional[str]:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


async def _get_owned_product(db: AsyncSession, product_id: str, user: User) -> Product:
    prod = await db.get(Product, product_id)
    if not prod:
        raise HTTPException(status_code=404, detail="商品不存在")
    if user.role != "super_admin" and prod.exhibition_id != user.company_id:
        raise HTTPException(status_code=403, detail="權限不足")
    return prod


@router.get("/images/{image_id}")
async def get_product_image(
    image_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    image = await db.get(ProductImage, image_id)
    if not image or (current_user.role != "super_admin" and image.company_id != current_user.company_id):
        raise HTTPException(status_code=404, detail="圖片不存在")
    return Response(
        content=image.data,
        media_type=image.content_type,
        headers={"Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"},
    )


@router.put("/{product_id}/image", response_model=ProductResponse)
async def set_product_image(
    product_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Replace the product's picture. The request body is the raw image file."""
    prod = await _get_owned_product(db, product_id, current_user)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="圖片太大")
    content_type = _sniff_image_type(bytes(data))
    if not content_type:
        raise HTTPException(status_code=400, detail="只支援 JPG、PNG、WebP 圖片")

    now = int(time.time() * 1000)
    image = ProductImage(
        id=str(uuid.uuid4()), product_id=prod.id, company_id=prod.exhibition_id,
        content_type=content_type, data=bytes(data), created_at=now,
    )
    await db.execute(delete(ProductImage).where(ProductImage.product_id == prod.id))
    db.add(image)
    prod.image_id = image.id
    prod.updated_at = now
    await db.commit()
    return _resp(prod)


@router.delete("/{product_id}/image", response_model=ProductResponse)
async def delete_product_image(
    product_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    prod = await _get_owned_product(db, product_id, current_user)
    await db.execute(delete(ProductImage).where(ProductImage.product_id == prod.id))
    prod.image_id = None
    prod.updated_at = int(time.time() * 1000)
    await db.commit()
    return _resp(prod)
