from typing import Optional, TypedDict

from models import Citation, Conflict, Source


class AgentState(TypedDict):
    # Input
    report_id: str
    query: str
    max_sources: int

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
