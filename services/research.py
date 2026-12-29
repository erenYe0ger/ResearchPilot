import asyncio
from datetime import datetime, timezone
import json
import logging
from typing import AsyncIterator, Optional

from langchain_core.messages import HumanMessage

from agents.graph import graph
from db import get_db
from models import ReportStatus

logger = logging.getLogger(__name__)

COLLECTION_NAME = "reports"

_subscribers: dict[str, set[asyncio.Queue]] = {}


def _publish_event(report_id: str, payload: Optional[dict]) -> None:
    for queue in _subscribers.get(report_id, set()):
        queue.put_nowait(payload)


async def create_report(report_id: str, owner_id: str, query: str, max_sources: int) -> None:
    collection = get_db()[COLLECTION_NAME]
    await collection.insert_one(
        {
            "report_id": report_id,
            "owner_id": owner_id,
            "query": query,
            "max_sources": max_sources,
            "status": ReportStatus.PENDING.value,
            "report_content": None,
            "citations": [],
            "created_at": datetime.now(timezone.utc),
        }
    )


async def get_report(report_id: str, owner_id: str) -> Optional[dict]:
    collection = get_db()[COLLECTION_NAME]
    return await collection.find_one({"report_id": report_id, "owner_id": owner_id})


async def list_reports(owner_id: str, limit: int = 30) -> list[dict]:
    collection = get_db()[COLLECTION_NAME]
    cursor = (
        collection.find(
            {"owner_id": owner_id},
            {"_id": 0, "report_id": 1, "query": 1, "status": 1, "created_at": 1},
        )
        .sort("created_at", -1)
        .limit(limit)
    )
    return await cursor.to_list(length=limit)


async def delete_report(report_id: str, owner_id: str) -> bool:
    collection = get_db()[COLLECTION_NAME]
    result = await collection.delete_one({"report_id": report_id, "owner_id": owner_id})
    return result.deleted_count > 0


async def run_research_pipeline(report_id: str, query: str, max_sources: int) -> None:
    collection = get_db()[COLLECTION_NAME]
    initial_state = {
        "report_id": report_id,
        "query": query,
        "max_sources": max_sources,
        "status": ReportStatus.PENDING,
        "history": [HumanMessage(content=query)],
        "sub_queries": [],
        "sources": [],
        "raw_citations": [],
        "draft": "",
        "final_report": None,
        "critique": None,
        "conflicts": [],
        "is_approved": False,
        "revision_count": 0,
        "max_revisions": 2,
    }

    try:
        async for update in graph.astream(initial_state, stream_mode="updates"):
            for node_name, node_output in update.items():
                fields: dict = {}
                if "status" in node_output:
                    fields["status"] = node_output["status"].value
                if "final_report" in node_output and node_output["final_report"] is not None:
                    fields["report_content"] = node_output["final_report"]
                if "sources" in node_output:
                    fields["sources"] = [s.model_dump() for s in node_output["sources"]]
                if "raw_citations" in node_output:
                    fields["citations"] = [c.model_dump() for c in node_output["raw_citations"]]
                if "conflicts" in node_output:
                    fields["conflicts"] = [c.model_dump() for c in node_output["conflicts"]]

                if fields:
                    await collection.update_one({"report_id": report_id}, {"$set": fields})
                    logger.info("[%s] Node '%s' updated MongoDB: %s", report_id, node_name, list(fields.keys()))

                event = {"report_id": report_id, "node": node_name}
                if "status" in fields:
                    event["status"] = fields["status"]
                if "report_content" in fields:
                    event["report_content"] = fields["report_content"]
                if "citations" in fields:
                    event["citations"] = fields["citations"]
                _publish_event(report_id, event)
    except Exception as exc:
        logger.exception("[%s] Research pipeline failed: %s", report_id, exc)
        await collection.update_one(
            {"report_id": report_id},
            {"$set": {"status": ReportStatus.FAILED.value, "error": str(exc)}},
        )
        _publish_event(
            report_id,
            {"report_id": report_id, "status": ReportStatus.FAILED.value, "error": str(exc)},
        )
    finally:
        _publish_event(report_id, None)


async def stream_report_events(doc: dict) -> AsyncIterator[str]:
    report_id = doc["report_id"]
    initial_payload = {
        "report_id": report_id,
        "status": doc["status"],
        "report_content": doc.get("report_content"),
        "citations": doc.get("citations", []),
    }
    if doc.get("error"):
        initial_payload["error"] = doc["error"]

    yield f"data: {json.dumps(initial_payload)}\n\n"

    if doc["status"] in (ReportStatus.DONE.value, ReportStatus.FAILED.value):
        return

    queue: asyncio.Queue = asyncio.Queue()
    _subscribers.setdefault(report_id, set()).add(queue)
    try:
        while True:
            event = await queue.get()
            if event is None:
                break
            yield f"data: {json.dumps(event)}\n\n"
    finally:
        subs = _subscribers.get(report_id)
        if subs:
            subs.discard(queue)
            if not subs:
                _subscribers.pop(report_id, None)
