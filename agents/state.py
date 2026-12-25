from typing import Annotated, Optional, TypedDict

from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages

from models import Citation, Conflict, ReportStatus, Source


class AgentState(TypedDict):
    # Input
    report_id: str
    query: str
    max_sources: int
    status: ReportStatus

    # Conversation / execution log (auto-appends messages via add_messages)
    history: Annotated[list[AnyMessage], add_messages]

    # Planner
    sub_queries: list[str]  # Sub-questions or search queries

    # Research
    sources: list[Source]
    raw_citations: list[Citation]

    # Writer
    draft: str
    final_report: Optional[str]

    # Critique loop
    critique: Optional[str]
    conflicts: list[Conflict]
    is_approved: bool
    revision_count: int
    max_revisions: int
