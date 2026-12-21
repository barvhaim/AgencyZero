import asyncio
import logging
import os
import time

from collections import deque
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request, status
from pydantic import BaseModel, Field

from .auth import authenticate
from .callback import publish_decision
from .decision import evaluate_decision

from fastapi.responses import JSONResponse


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


class DecisionRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=256)
    call_id: str = Field(min_length=1, max_length=256)
    tool: str = Field(min_length=1, max_length=128)
    state: str = Field(min_length=1, max_length=64_000)


class DecisionResponse(BaseModel):
    option: str
    probability: float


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
)


@app.middleware("http")
async def limit_request_size(request: Request, call_next):
    content_length = request.headers.get("content-length")

    if content_length:
        try:
            if int(content_length) > MAX_REQUEST_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request body too large"},
                )
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"detail": "Invalid Content-Length"},
            )

    body = bytearray()

    async for chunk in request.stream():
        body.extend(chunk)

        if len(body) > MAX_REQUEST_BYTES:
            return JSONResponse(
                status_code=413,
                content={"detail": "Request body too large"},
            )

    async def receive():
        return {
            "type": "http.request",
            "body": bytes(body),
            "more_body": False,
        }

    request = Request(request.scope, receive)

    return await call_next(request)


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


@app.post(
    "/decision",
    response_model=list[DecisionResponse],
    dependencies=[Depends(authenticate)],
)
async def decision(request: DecisionRequest):
    await enforce_rate_limit()

    acquired = False

    try:
        await asyncio.wait_for(
            inference_semaphore.acquire(),
            timeout=10,
        )
        acquired = True

        logger.info(
            "Evaluating tool %s for session %s",
            request.tool,
            request.session_id,
        )

        decisions = await evaluate_decision(request.state)

    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Inference capacity is currently full",
        ) from None

    except RuntimeError:
        logger.exception("Granite inference failed")

        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Granite inference failed",
        ) from None

    finally:
        if acquired:
            inference_semaphore.release()

    # Do not hold an inference slot while publishing the callback.
    try:
        await publish_decision(
            session_id=request.session_id,
            call_id=request.call_id,
            tool=request.tool,
            decisions=decisions,
        )
    except Exception:
        # A callback must never invalidate a successful inference.
        logger.exception("Unexpected controller callback failure")

    return decisions