import os
from typing import Optional

from dotenv import load_dotenv
from tavily import AsyncTavilyClient

from models import Source

load_dotenv()

_client: Optional[AsyncTavilyClient] = None


def get_tavily_client() -> AsyncTavilyClient:
    global _client

    if _client is None:
        api_key = os.getenv("TAVILY_API_KEY")
        if not api_key:
            raise ValueError("TAVILY_API_KEY is not set in environment variables")
        _client = AsyncTavilyClient(api_key=api_key)

    return _client


async def web_search(query: str, max_results: int = 5) -> list[Source]:
    client = get_tavily_client()
    response = await client.search(query=query, max_results=max_results)

    results = response.get("results", [])
    return [
        Source(
            title=item.get("title", ""),
            url=item.get("url", ""),
            content=item.get("content", ""),
        )
        for item in results
        if item.get("url")
    ]
