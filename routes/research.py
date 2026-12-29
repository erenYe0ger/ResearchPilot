import asyncio
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from auth import get_owner_id
from models import (
    ChatResponse,
    ChatTurn,
    ReportStatus,
    ReportSummary,
    ResearchRequest,
    ResearchResponse,
)
from services.research import (
    create_or_append_turn,
    delete_chat,
    get_chat,
    get_turn_doc,
    list_chats,
    run_research_pipeline,
    stream_turn_events,
)

router = APIRouter(prefix="/research", tags=["research"])


@router.get("", response_model=list[ReportSummary])
async def get_history(owner_id: str = Depends(get_owner_id)):
    docs = await list_chats(owner_id)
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
    is_new_chat = not bool(request.chat_id)
    chat_id = request.chat_id or str(uuid4())
    turn_id = str(uuid4())

    prior_turns = await create_or_append_turn(
        chat_id=chat_id,
        turn_id=turn_id,
        owner_id=owner_id,
        query=request.query,
        max_sources=request.max_sources,
        is_new_chat=is_new_chat,
    )
    if prior_turns is None:
        raise HTTPException(status_code=404, detail="Chat not found")

    asyncio.create_task(
        run_research_pipeline(
            chat_id=chat_id,
            turn_id=turn_id,
            query=request.query,
            max_sources=request.max_sources,
            prior_turns=prior_turns,
        )
    )
    return ResearchResponse(report_id=turn_id, chat_id=chat_id, status=ReportStatus.PENDING)


@router.get("/{chat_id}", response_model=ChatResponse)
async def get_research_chat(chat_id: str, owner_id: str = Depends(get_owner_id)):
    doc = await get_chat(chat_id, owner_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Chat not found")

    turns = [
        ChatTurn(
            turn_id=t["turn_id"],
            query=t["query"],
            status=ReportStatus(t["status"]),
            report_content=t.get("report_content"),
            citations=t.get("citations", []),
            error=t.get("error"),
        )
        for t in doc.get("turns", [])
    ]
    return ChatResponse(chat_id=doc["chat_id"], title=doc["title"], turns=turns)


@router.get("/{turn_id}/stream")
async def stream_research(turn_id: str, owner_id: str = Depends(get_owner_id)):
    found = await get_turn_doc(turn_id, owner_id)
    if not found:
        raise HTTPException(status_code=404, detail="Research turn not found")

    chat_id, turn = found
    return StreamingResponse(
        stream_turn_events(chat_id, turn),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.delete("/{chat_id}", status_code=204)
async def remove_research_chat(chat_id: str, owner_id: str = Depends(get_owner_id)):
    deleted = await delete_chat(chat_id, owner_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Chat not found")
