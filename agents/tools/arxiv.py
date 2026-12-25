import asyncio

import arxiv

from models import Source


def _search_sync(query: str, max_results: int) -> list[Source]:
    client = arxiv.Client()
    search = arxiv.Search(
        query=query,
        max_results=max_results,
        sort_by=arxiv.SortCriterion.Relevance,
    )

    sources: list[Source] = []
    for paper in client.results(search):
        authors = ", ".join(a.name for a in paper.authors[:5])
        published = paper.published.strftime("%Y-%m-%d") if paper.published else "unknown"
        content = f"Authors: {authors} | Published: {published}\n\n{paper.summary}"

        sources.append(
            Source(
                title=paper.title,
                url=paper.entry_id,
                content=content,
            )
        )
    return sources


async def arxiv_search(query: str, max_results: int = 3) -> list[Source]:
    return await asyncio.to_thread(_search_sync, query, max_results)
