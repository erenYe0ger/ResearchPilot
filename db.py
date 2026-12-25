import logging
import os
from typing import Optional

from dotenv import load_dotenv
from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

load_dotenv()

logger = logging.getLogger(__name__)

_client: Optional[AsyncMongoClient] = None
_db: Optional[AsyncDatabase] = None


async def init_db() -> None:
    global _client, _db

    uri = os.getenv("MONGODB_URI")
    if not uri:
        raise ValueError("MONGODB_URI is not set in environment variables")

    db_name = os.getenv("MONGODB_DB_NAME", "research_pilot")
    _client = AsyncMongoClient(uri)
    _db = _client[db_name]
    await _client.admin.command("ping")
    logger.info("Connected to MongoDB database: %s", db_name)


async def close_db() -> None:
    global _client, _db

    if _client is not None:
        await _client.close()
        _client = None
        _db = None
        logger.info("Closed MongoDB connection")


def get_db() -> AsyncDatabase:
    if _db is None:
        raise RuntimeError("Database is not initialized. Call init_db() first.")
    return _db
