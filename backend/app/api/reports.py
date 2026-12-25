from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.auth.jwt import get_current_user
from app.api.products import resolve_company_id
from app.schemas.reports import DailyReportResponse
from app.services.report_service import get_daily_report
from app.services.vendor_report_service import date_range_ms, get_vendor_report, month_range_ms

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("/daily", response_model=DailyReportResponse)
async def daily_report(
    date: str = Query(..., description="Date in YYYYMMDD format"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await get_daily_report(db, current_user.company_id, date)


def _report_company(current_user: User, company_id: Optional[str]) -> str:
    if current_user.role not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="權限不足")
    return resolve_company_id(current_user, company_id)


@router.get("/vendors")
async def vendor_report(
    start_date: str = Query(..., description="First day, YYYY-MM-DD (Asia/Taipei)"),
    end_date: str = Query(..., description="Last day, included, YYYY-MM-DD (Asia/Taipei)"),
    vendor_id: Optional[str] = Query(default=None),
    company_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cid = _report_company(current_user, company_id)
    vendors = await get_vendor_report(db, cid, *date_range_ms(start_date, end_date), vendor_id)
    return {"start_date": start_date, "end_date": end_date, "vendors": vendors}


# Still called by devices that have not updated past v5.5
@router.get("/vendor-monthly")
async def vendor_monthly_report(
    month: str = Query(..., description="Month in YYYY-MM format (Asia/Taipei)"),
    vendor_id: Optional[str] = Query(default=None),
    company_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cid = _report_company(current_user, company_id)
    return {"month": month, "vendors": await get_vendor_report(db, cid, *month_range_ms(month), vendor_id)}
