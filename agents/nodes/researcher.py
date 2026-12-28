import asyncio
import logging

from langchain_core.messages import AIMessage

from agents.state import AgentState
from agents.tools.arxiv import arxiv_search
from agents.tools.search import web_search
from models import ReportStatus, Source

logger = logging.getLogger(__name__)


async def researcher_node(state: AgentState) -> dict:
    report_id = state["report_id"]
    sub_queries = state["sub_queries"]
    max_sources = state["max_sources"]

    logger.info("[%s] Researching %d sub-queries (max_sources=%d)", report_id, len(sub_queries), max_sources)

    tasks = []
    for query in sub_queries:
        tasks.append(web_search(query))
        tasks.append(arxiv_search(query))

    results = await asyncio.gather(*tasks, return_exceptions=True)

    seen_urls: set[str] = set()
    sources: list[Source] = []

    for result in results:
        if isinstance(result, Exception):
            logger.warning("[%s] Search task failed: %s", report_id, result)
            continue

        for source in result:
            if source.url in seen_urls:
                continue
            seen_urls.add(source.url)
            sources.append(source)

            if len(sources) >= max_sources:
                break

        if len(sources) >= max_sources:
            break

    logger.info("[%s] Gathered %d unique sources", report_id, len(sources))

    return {
        "sources": sources,
        "status": ReportStatus.WRITING,
        "history": [
            AIMessage(
                content=f"Gathered {len(sources)} unique sources across {len(sub_queries)} sub-queries.",
                name="researcher",
            )
        ],
    }
