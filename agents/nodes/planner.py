import logging

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from agents.tools.llm import get_llm
from agents.state import AgentState
from models import ReportStatus

logger = logging.getLogger(__name__)

MAX_SUB_QUERIES = 5


class PlannerOutput(BaseModel):
    sub_queries: list[str] = Field(
        ...,
        description="Focused search sub-queries to research the main topic",
    )


SYSTEM_PROMPT = (
    "You are a research planning agent. Break the user's research topic into "
    f"at most {MAX_SUB_QUERIES} clear, focused, non-overlapping search sub-queries "
    "that together cover the topic thoroughly."
)


async def planner_node(state: AgentState) -> dict:
    report_id = state["report_id"]
    query = state["query"]
    logger.info("[%s] Planning sub-queries for: %s", report_id, query)

    llm = get_llm().with_structured_output(PlannerOutput)
    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        HumanMessage(content=query),
    ]

    result: PlannerOutput = await llm.ainvoke(messages)
    sub_queries = result.sub_queries[:MAX_SUB_QUERIES]

    logger.info("[%s] Generated %d sub-queries", report_id, len(sub_queries))

    return {
        "sub_queries": sub_queries,
        "status": ReportStatus.RESEARCHING,
        "history": [
            AIMessage(
                content=f"Planned {len(sub_queries)} sub-queries: {sub_queries}",
                name="planner",
            )
        ],
    }
