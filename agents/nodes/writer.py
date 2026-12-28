import logging

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from agents.state import AgentState
from agents.tools.llm import get_llm
from models import ReportStatus

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = (
    "You are an expert research writer. Write a clear, well-structured, comprehensive "
    "research report in Markdown using ONLY the provided sources. "
    "Cite sources inline using markdown links or [number] references corresponding to the source list, "
    "and include a 'References' section at the end. "
    "If critic feedback is provided, carefully address every point while improving the draft."
)


def _format_sources(sources: list) -> str:
    if not sources:
        return "No sources provided."

    parts = []
    for i, source in enumerate(sources, start=1):
        parts.append(f"[{i}] {source.title}\nURL: {source.url}\n{source.content}")
    return "\n\n---\n\n".join(parts)


async def writer_node(state: AgentState) -> dict:
    report_id = state["report_id"]
    query = state["query"]
    sources = state.get("sources", [])
    critique = state.get("critique")
    previous_draft = state.get("draft")
    revision_count = state.get("revision_count", 0)

    is_revision = bool(critique and previous_draft)
    logger.info(
        "[%s] Writing report (revision=%d, sources=%d)",
        report_id,
        revision_count,
        len(sources),
    )

    formatted_sources = _format_sources(sources)
    prompt = f"Research Topic: {query}\n\nSources:\n{formatted_sources}"

    if is_revision:
        prompt += (
            f"\n\nPrevious Draft:\n{previous_draft}\n\n"
            f"Critic Feedback (please address this in the revised draft):\n{critique}"
        )

    llm = get_llm()
    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        HumanMessage(content=prompt),
    ]

    response = await llm.ainvoke(messages)
    draft = response.content if isinstance(response.content, str) else str(response.content)

    logger.info("[%s] Draft generated (%d chars)", report_id, len(draft))

    return {
        "draft": draft,
        "status": ReportStatus.CRITIQUING,
        "history": [
            AIMessage(
                content=f"Generated draft (revision {revision_count}, {len(draft)} chars).",
                name="writer",
            )
        ],
    }
