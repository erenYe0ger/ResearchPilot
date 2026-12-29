import asyncio
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from auth import get_owner_id
from models import ReportStatus, ReportSummary, ResearchRequest, ResearchResponse
from services.research import (
    create_report,
    delete_report,
    get_report,
    list_reports,
    run_research_pipeline,
    stream_report_events,
)

router = APIRouter(prefix="/research", tags=["research"])


@router.get("", response_model=list[ReportSummary])
async def get_history(owner_id: str = Depends(get_owner_id)):
    docs = await list_reports(owner_id)
    return [
        ReportSummary(
            report_id=d["report_id"],
            query=d["query"],
            status=ReportStatus(d["status"]),
            created_at=d.get("created_at", datetime.now(timezone.utc)),
        )
        for d in docs
    ]


@router.post("", response_model=ResearchResponse, status_code=202)
async def start_research(request: ResearchRequest, owner_id: str = Depends(get_owner_id)):
    report_id = str(uuid4())
    await create_report(report_id, owner_id, request.query, request.max_sources)
    asyncio.create_task(run_research_pipeline(report_id, request.query, request.max_sources))
    return ResearchResponse(report_id=report_id, status=ReportStatus.PENDING)


@router.get("/{report_id}", response_model=ResearchResponse)
async def get_research(report_id: str, owner_id: str = Depends(get_owner_id)):
    doc = await get_report(report_id, owner_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Report not found")

    return ResearchResponse(
        report_id=doc["report_id"],
        status=ReportStatus(doc["status"]),
        report_content=doc.get("report_content"),
        citations=doc.get("citations", []),
    )


@router.get("/{report_id}/stream")
async def stream_research(report_id: str, owner_id: str = Depends(get_owner_id)):
    doc = await get_report(report_id, owner_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Report not found")

    return StreamingResponse(
        stream_report_events(doc),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.delete("/{report_id}", status_code=204)
async def remove_research(report_id: str, owner_id: str = Depends(get_owner_id)):
    deleted = await delete_report(report_id, owner_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Report not found")
