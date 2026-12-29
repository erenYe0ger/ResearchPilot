import asyncio
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from models import ReportStatus, ResearchRequest, ResearchResponse
from services.research import (
    create_report,
    get_report,
    run_research_pipeline,
    stream_report_events,
)

router = APIRouter(prefix="/research", tags=["research"])


@router.post("", response_model=ResearchResponse, status_code=202)
async def start_research(request: ResearchRequest):
    report_id = str(uuid4())
    await create_report(report_id, request.query, request.max_sources)
    asyncio.create_task(run_research_pipeline(report_id, request.query, request.max_sources))
    return ResearchResponse(report_id=report_id, status=ReportStatus.PENDING)


@router.get("/{report_id}", response_model=ResearchResponse)
async def get_research(report_id: str):
    doc = await get_report(report_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Report not found")

    return ResearchResponse(
        report_id=doc["report_id"],
        status=ReportStatus(doc["status"]),
        report_content=doc.get("report_content"),
        citations=doc.get("citations", []),
    )


@router.get("/{report_id}/stream")
async def stream_research(report_id: str):
    doc = await get_report(report_id)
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
