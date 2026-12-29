import asyncio
from datetime import datetime, timezone
import json
import logging
from typing import AsyncIterator, Optional

from langchain_core.messages import AIMessage, HumanMessage

from agents.graph import graph
from db import get_db
from models import ReportStatus

logger = logging.getLogger(__name__)

COLLECTION_NAME = "chats"

_subscribers: dict[str, set[asyncio.Queue]] = {}


def _publish_event(turn_id: str, payload: Optional[dict]) -> None:
    for queue in _subscribers.get(turn_id, set()):
        queue.put_nowait(payload)


async def create_or_append_turn(
    chat_id: str,
    turn_id: str,
    owner_id: str,
    query: str,
    max_sources: int,
    is_new_chat: bool,
) -> Optional[list[dict]]:
    collection = get_db()[COLLECTION_NAME]
    now = datetime.now(timezone.utc)
    turn_doc = {
        "turn_id": turn_id,
        "query": query,
        "max_sources": max_sources,
        "status": ReportStatus.PENDING.value,
        "report_content": None,
        "citations": [],
        "error": None,
        "created_at": now,
    }

    if is_new_chat:
        await collection.insert_one(
            {
                "chat_id": chat_id,
                "owner_id": owner_id,
                "title": query,
                "created_at": now,
                "updated_at": now,
                "turns": [turn_doc],
            }
        )
        return []

    existing = await collection.find_one({"chat_id": chat_id, "owner_id": owner_id})
    if not existing:
        return None

    prior_turns = existing.get("turns", [])
    await collection.update_one(
        {"chat_id": chat_id, "owner_id": owner_id},
        {"$push": {"turns": turn_doc}, "$set": {"updated_at": now}},
    )
    return prior_turns


async def get_chat(chat_id: str, owner_id: str) -> Optional[dict]:
    collection = get_db()[COLLECTION_NAME]
    return await collection.find_one({"chat_id": chat_id, "owner_id": owner_id})


async def get_turn_doc(turn_id: str, owner_id: str) -> Optional[tuple[str, dict]]:
    collection = get_db()[COLLECTION_NAME]
    chat = await collection.find_one({"owner_id": owner_id, "turns.turn_id": turn_id})
    if not chat:
        return None
    for turn in chat.get("turns", []):
        if turn["turn_id"] == turn_id:
            return chat["chat_id"], turn
    return None


async def list_chats(owner_id: str, limit: int = 30) -> list[dict]:
    collection = get_db()[COLLECTION_NAME]
    cursor = (
        collection.find(
            {"owner_id": owner_id},
            {"_id": 0, "chat_id": 1, "title": 1, "created_at": 1, "turns": {"$slice": -1}},
        )
        .sort("updated_at", -1)
        .limit(limit)
    )
    docs = await cursor.to_list(length=limit)
    summaries = []
    for d in docs:
        last_turn = d["turns"][0] if d.get("turns") else {}
        summaries.append(
            {
                "report_id": d["chat_id"],
                "query": d["title"],
                "status": last_turn.get("status", ReportStatus.PENDING.value),
                "created_at": d.get("created_at", datetime.now(timezone.utc)),
            }
        )
    return summaries


async def delete_chat(chat_id: str, owner_id: str) -> bool:
    collection = get_db()[COLLECTION_NAME]
    result = await collection.delete_one({"chat_id": chat_id, "owner_id": owner_id})
    return result.deleted_count > 0


async def run_research_pipeline(
    chat_id: str,
    turn_id: str,
    query: str,
    max_sources: int,
    prior_turns: Optional[list[dict]] = None,
) -> None:
    collection = get_db()[COLLECTION_NAME]

    history = []
    for t in (prior_turns or [])[-3:]:
        history.append(HumanMessage(content=t["query"]))
        if t.get("report_content"):
            history.append(AIMessage(content=t["report_content"][:1000]))
    history.append(HumanMessage(content=query))

    initial_state = {
        "report_id": turn_id,
        "query": query,
        "max_sources": max_sources,
        "status": ReportStatus.PENDING,
        "history": history,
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
                    fields["turns.$.status"] = node_output["status"].value
                if "final_report" in node_output and node_output["final_report"] is not None:
                    fields["turns.$.report_content"] = node_output["final_report"]
                if "sources" in node_output:
                    fields["turns.$.sources"] = [s.model_dump() for s in node_output["sources"]]
                if "raw_citations" in node_output:
                    fields["turns.$.citations"] = [c.model_dump() for c in node_output["raw_citations"]]
                if "conflicts" in node_output:
                    fields["turns.$.conflicts"] = [c.model_dump() for c in node_output["conflicts"]]

                if fields:
                    await collection.update_one(
                        {"chat_id": chat_id, "turns.turn_id": turn_id},
                        {"$set": fields},
                    )
                    logger.info("[%s] Node '%s' updated MongoDB", turn_id, node_name)

                event = {"report_id": turn_id, "chat_id": chat_id, "node": node_name}
                if "turns.$.status" in fields:
                    event["status"] = fields["turns.$.status"]
                if "turns.$.report_content" in fields:
                    event["report_content"] = fields["turns.$.report_content"]
                if "turns.$.citations" in fields:
                    event["citations"] = fields["turns.$.citations"]
                _publish_event(turn_id, event)
    except Exception as exc:
        logger.exception("[%s] Research pipeline failed: %s", turn_id, exc)
        await collection.update_one(
            {"chat_id": chat_id, "turns.turn_id": turn_id},
            {
                "$set": {
                    "turns.$.status": ReportStatus.FAILED.value,
                    "turns.$.error": str(exc),
                }
            },
        )
        _publish_event(
            turn_id,
            {
                "report_id": turn_id,
                "chat_id": chat_id,
                "status": ReportStatus.FAILED.value,
                "error": str(exc),
            },
        )
    finally:
        _publish_event(turn_id, None)


async def stream_turn_events(chat_id: str, turn: dict) -> AsyncIterator[str]:
    turn_id = turn["turn_id"]
    initial_payload = {
        "report_id": turn_id,
        "chat_id": chat_id,
        "status": turn["status"],
        "report_content": turn.get("report_content"),
        "citations": turn.get("citations", []),
    }
    if turn.get("error"):
        initial_payload["error"] = turn["error"]

    yield f"data: {json.dumps(initial_payload)}\n\n"

    if turn["status"] in (ReportStatus.DONE.value, ReportStatus.FAILED.value):
        return

    queue: asyncio.Queue = asyncio.Queue()
    _subscribers.setdefault(turn_id, set()).add(queue)
    try:
        while True:
            event = await queue.get()
            if event is None:
                break
            yield f"data: {json.dumps(event)}\n\n"
    finally:
        subs = _subscribers.get(turn_id)
        if subs:
            subs.discard(queue)
            if not subs:
                _subscribers.pop(turn_id, None)
