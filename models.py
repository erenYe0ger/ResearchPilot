from datetime import datetime, timezone
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class ReportStatus(str, Enum):
    PENDING = "pending"
    RESEARCHING = "researching"
    CRITIQUING = "critiquing"
    WRITING = "writing"
    DONE = "done"
    FAILED = "failed"


class Source(BaseModel):
    title: str
    url: str
    content: str


class Citation(BaseModel):
    source_url: str
    quote: str
    note: Optional[str] = None


class Conflict(BaseModel):
    topic: str
    description: str
    sources: list[str] = Field(default_factory=list, description="URLs or titles of conflicting sources")


class WriterOutput(BaseModel):
    draft: str = Field(..., description="Full research report in Markdown with inline citations and a References section.")
    citations: list[Citation] = Field(
        default_factory=list,
        description="Structured list of citations actually used in the draft.",
    )


class CriticOutput(BaseModel):
    is_approved: bool = Field(
        ...,
        description="True if the draft is accurate, well-supported by sources, and ready to publish.",
    )
    critique: str = Field(
        ...,
        description="Specific, actionable feedback for improving the draft, or a brief approval note.",
    )
    conflicts: list[Conflict] = Field(
        default_factory=list,
        description="Any factual contradictions or disagreements found between sources.",
    )


class ResearchRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=500, description="Research topic or question")
    max_sources: int = Field(default=5, ge=1, le=20, description="Maximum number of sources to gather")
    chat_id: Optional[str] = Field(default=None, description="Existing chat ID to continue, or omit to start a new chat")


class ChatTurn(BaseModel):
    turn_id: str
    query: str
    status: ReportStatus = ReportStatus.PENDING
    report_content: Optional[str] = None
    citations: list[Citation] = Field(default_factory=list)
    error: Optional[str] = None


class ResearchResponse(BaseModel):
    report_id: str = Field(..., description="Unique identifier for this research turn")
    chat_id: str = Field(..., description="Chat thread identifier")
    status: ReportStatus = Field(default=ReportStatus.PENDING, description="Current state of the turn")
    report_content: Optional[str] = Field(default=None, description="Final generated report content")
    citations: list[Citation] = Field(default_factory=list, description="Citations used in the report")


class ChatResponse(BaseModel):
    chat_id: str
    title: str
    turns: list[ChatTurn] = Field(default_factory=list)


class ReportSummary(BaseModel):
    report_id: str
    query: str
    status: ReportStatus
    created_at: datetime


class UserInfo(BaseModel):
    user_id: str
    email: str
    name: str
    picture: Optional[str] = None
