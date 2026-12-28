import logging

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from agents.state import AgentState
from agents.tools.llm import get_llm
from models import CriticOutput, ReportStatus

logger = logging.getLogger(__name__)


SYSTEM_PROMPT = (
    "You are a strict research critic. Review the draft report against the provided sources.\n"
    "Check for:\n"
    "1. Factual conflicts or contradictions between sources (report them in `conflicts`).\n"
    "2. Claims that are unsupported by the provided sources.\n"
    "3. Missing key aspects of the research topic.\n"
    "4. Clarity, structure, and citation accuracy (verify every citation URL exists in sources and quotes match).\n\n"
    "Set `is_approved` to true ONLY if the draft is accurate, well-cited, and addresses the topic well."
)


def _format_sources(sources: list) -> str:
    if not sources:
        return "No sources provided."

    return "\n\n---\n\n".join(
        f"[{i}] {s.title}\nURL: {s.url}\n{s.content}" for i, s in enumerate(sources, start=1)
    )


def _format_citations(citations: list) -> str:
    if not citations:
        return "No citations provided."

    return "\n".join(
        f"- {c.source_url}: \"{c.quote}\"" + (f" ({c.note})" if c.note else "")
        for c in citations
    )


async def critic_node(state: AgentState) -> dict:
    report_id = state["report_id"]
    query = state["query"]
    sources = state.get("sources", [])
    draft = state.get("draft", "")
    citations = state.get("raw_citations", [])
    revision_count = state.get("revision_count", 0)
    max_revisions = state.get("max_revisions", 2)

    logger.info("[%s] Critiquing draft (revision=%d/%d)", report_id, revision_count, max_revisions)

    prompt = (
        f"Research Topic: {query}\n\n"
        f"Sources:\n{_format_sources(sources)}\n\n"
        f"Draft Report:\n{draft}\n\n"
        f"Citations:\n{_format_citations(citations)}"
    )

    llm = get_llm().with_structured_output(CriticOutput)
    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        HumanMessage(content=prompt),
    ]

    result: CriticOutput = await llm.ainvoke(messages)
    next_revision = revision_count + 1
    done = result.is_approved or next_revision >= max_revisions

    logger.info(
        "[%s] Critic result: approved=%s, conflicts=%d, done=%s",
        report_id,
        result.is_approved,
        len(result.conflicts),
        done,
    )

    update: dict = {
        "critique": result.critique,
        "conflicts": result.conflicts,
        "is_approved": result.is_approved,
        "revision_count": next_revision,
        "status": ReportStatus.DONE if done else ReportStatus.WRITING,
        "history": [
            AIMessage(
                content=(
                    f"Critique complete: approved={result.is_approved}, "
                    f"conflicts={len(result.conflicts)}. {result.critique}"
                ),
                name="critic",
            )
        ],
    }

    if done:
        update["final_report"] = draft

    return update
