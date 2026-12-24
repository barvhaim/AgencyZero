import asyncio
import logging
import os
import time

from collections import deque
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import records
from .adapters import ADAPTERS
from .auth import authenticate, authenticate_reader


logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("granite-switch")

MAX_REQUEST_BYTES = 300 * 1024
MAX_REQUESTS_PER_MINUTE = 30
MAX_CONCURRENT_INFERENCES = 2

request_timestamps: deque[float] = deque()
rate_limit_lock = asyncio.Lock()
inference_semaphore = asyncio.Semaphore(
    MAX_CONCURRENT_INFERENCES
)


class BodySizeLimit:
    """Reject oversized bodies, then replay the body to the app."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        body = bytearray()
        more_body = True

        while more_body:
            message = await receive()

            if message["type"] == "http.disconnect":
                return

            body.extend(message.get("body", b""))
            more_body = message.get("more_body", False)

            if len(body) > MAX_REQUEST_BYTES:
                response = JSONResponse(
                    status_code=413,
                    content={"detail": "Request body too large"},
                )
                return await response(scope, receive, send)

        replayed = False

        async def replay():
            nonlocal replayed

            if replayed:
                return await receive()

            replayed = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, replay, send)


class DecisionRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=256)
    call_id: str = Field(min_length=1, max_length=256)
    tool: str = Field(min_length=1, max_length=128)
    state: str = Field(min_length=1, max_length=64_000)
    args: str = Field(default="", max_length=16_000)
    adapter: str = Field(default="decision", max_length=64)


class DecisionResponse(BaseModel):
    adapter: str
    verdict: str
    scores: dict[str, float]


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not os.getenv("HF_TOKEN"):
        logger.warning("HF_TOKEN is not configured")

    if not os.getenv("DECISION_SERVICE_TOKEN"):
        logger.warning("DECISION_SERVICE_TOKEN is not configured")

    yield


app = FastAPI(
    title="AgencyZero Granite Switch",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
app.add_middleware(BodySizeLimit)


async def enforce_rate_limit() -> None:
    now = time.monotonic()
    cutoff = now - 60

    async with rate_limit_lock:
        while request_timestamps and request_timestamps[0] <= cutoff:
            request_timestamps.popleft()

        if len(request_timestamps) >= MAX_REQUESTS_PER_MINUTE:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Decision request rate limit exceeded",
            )

        request_timestamps.append(now)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/records", dependencies=[Depends(authenticate_reader)])
async def list_records(session_id: list[str] = Query(default=[])):
    if not session_id:
        return list(records.RECORDS)

    session_ids = set(session_id)

    return [
        record
        for record in records.RECORDS
        if record.get("session_id") in session_ids
    ]


@app.post(
    "/decision",
    response_model=DecisionResponse,
    dependencies=[Depends(authenticate)],
)
async def decision(request: DecisionRequest):
    evaluate = ADAPTERS.get(request.adapter)

    if evaluate is None:
        raise HTTPException(status_code=404, detail="Unknown adapter")

    # Before the record is made: a refused call isn't recorded, so a flood of them can't grow
    # decisions.jsonl or push the real records out of memory.
    await enforce_rate_limit()

    record = {
        **request.model_dump(exclude={"state"}),
        "time": time.time(),
        "status": "pending",
    }
    records.RECORDS.append(record)
    acquired = False

    try:
        await asyncio.wait_for(inference_semaphore.acquire(), timeout=10)
        acquired = True
        record.update(await evaluate(request.state), status="ok")

    except asyncio.TimeoutError:
        record.update(status="error", error="Inference capacity is currently full")
        raise HTTPException(status_code=503, detail=record["error"]) from None

    except RuntimeError as error:
        record.update(status="error", error=str(error))
        raise HTTPException(status_code=502, detail="Granite inference failed") from None

    finally:
        if acquired:
            inference_semaphore.release()

        if record["status"] == "pending":
            record.update(status="error", error="Evaluation did not finish")

        record["seconds"] = round(time.time() - record["time"], 2)
        records.save(record)

    return record
