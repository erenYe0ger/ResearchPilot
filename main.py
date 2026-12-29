import asyncio
from contextlib import asynccontextmanager
import logging
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from langchain_core.messages import HumanMessage

from agents.graph import graph
from db import close_db, get_db, init_db
from models import ReportStatus, ResearchRequest, ResearchResponse

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

COLLECTION_NAME = "reports"


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield
    await close_db()


app = FastAPI(lifespan=lifespan)


async def _run_research_pipeline(report_id: str, query: str, max_sources: int) -> None:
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
    except Exception as exc:
        logger.exception("[%s] Research pipeline failed: %s", report_id, exc)
        await collection.update_one(
            {"report_id": report_id},
            {"$set": {"status": ReportStatus.FAILED.value, "error": str(exc)}},
        )


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/research", response_model=ResearchResponse, status_code=202)
async def start_research(request: ResearchRequest):
    report_id = str(uuid4())
    collection = get_db()[COLLECTION_NAME]

    await collection.insert_one(
        {
            "report_id": report_id,
            "query": request.query,
            "max_sources": request.max_sources,
            "status": ReportStatus.PENDING.value,
            "report_content": None,
        }
    )

    asyncio.create_task(_run_research_pipeline(report_id, request.query, request.max_sources))
    return ResearchResponse(report_id=report_id, status=ReportStatus.PENDING)


@app.get("/research/{report_id}", response_model=ResearchResponse)
async def get_research(report_id: str):
    collection = get_db()[COLLECTION_NAME]
    doc = await collection.find_one({"report_id": report_id})

    if not doc:
        raise HTTPException(status_code=404, detail="Report not found")

    return ResearchResponse(
        report_id=doc["report_id"],
        status=ReportStatus(doc["status"]),
        report_content=doc.get("report_content"),
        citations=doc.get("citations", []),
    )
