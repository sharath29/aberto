"""FastAPI app: the HTTP API the Aberto app uses to read and write its knowledge graph."""

from __future__ import annotations

import hmac
import logging
import os
from contextlib import asynccontextmanager

# Graphiti reports usage to its maintainers unless told not to; this service should not.
os.environ.setdefault("GRAPHITI_TELEMETRY_ENABLED", "false")

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from graphiti_core.llm_client.errors import RefusalError
from graphiti_core.errors import GroupIdValidationError

from . import logic
from .schemas import (
    EdgeResponse,
    EpisodeRequest,
    EpisodeResponse,
    FactRequest,
    RawGraph,
    SearchRequest,
    SearchResponse,
    VerdictRequest,
)
from .service import GraphService, NotFound, build_graphiti

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
log = logging.getLogger("graphiti-service")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.service = None
    service = GraphService(build_graphiti())
    app.state.service = service
    try:
        await service.start()
    except Exception:
        # Stay up so /healthz can say the database is not ready, and retry on the first request that needs it.
        log.exception("could not build indices at startup")
    yield
    await service.stop()


async def require_key(request: Request) -> None:
    """When GRAPHITI_API_KEY is set, every route except /healthz needs it in the x-api-key header. Unset means open, for local use."""
    expected = os.environ.get("GRAPHITI_API_KEY")
    if expected and not hmac.compare_digest(request.headers.get("x-api-key", ""), expected):
        raise HTTPException(status_code=401, detail="missing or wrong x-api-key")


app = FastAPI(title="Aberto graph service", lifespan=lifespan)
guarded = APIRouter(dependencies=[Depends(require_key)])


def service_of(request: Request) -> GraphService:
    return request.app.state.service


@app.exception_handler(NotFound)
async def not_found(_: Request, exc: NotFound):
    return JSONResponse(status_code=404, content={"detail": str(exc)})


# Only input problems are 422. A ValueError raised inside graphiti-core is a server fault and falls through to 500.
@app.exception_handler(logic.BadInput)
@app.exception_handler(GroupIdValidationError)
async def bad_value(_: Request, exc: Exception):
    return JSONResponse(status_code=422, content={"detail": str(exc)})


# Claude declined to read this text, on the fallback model too. Sending it again gives the same answer, so the app is told to stop.
@app.exception_handler(RefusalError)
async def refused(_: Request, exc: RefusalError):
    log.warning("extraction refused: %s", exc)
    return JSONResponse(status_code=422, content={"detail": f"The model declined to read this text: {exc}"})


@app.exception_handler(RequestValidationError)
async def bad_request(_: Request, exc: RequestValidationError):
    # The app expects detail to be a string, so the first problem is spelled out as one.
    first = exc.errors()[0] if exc.errors() else {}
    where = ".".join(str(part) for part in first.get("loc", []) if part != "body")
    return JSONResponse(status_code=422, content={"detail": f"{where}: {first.get('msg', 'invalid request')}"})


@app.exception_handler(Exception)
async def failure(_: Request, exc: Exception):
    log.exception("request failed")
    return JSONResponse(status_code=500, content={"detail": f"{type(exc).__name__}: {exc}"})


@app.get("/healthz")
async def healthz(request: Request):
    service = service_of(request)
    try:
        await service.check()
        if not service.ready:
            # The database came back after a failed start, so build the indices now.
            await service.start()
    except Exception as exc:
        return JSONResponse(status_code=503, content={"detail": f"database not ready: {type(exc).__name__}"})
    return {"ok": True}


@guarded.post("/episodes", response_model=EpisodeResponse)
async def post_episode(body: EpisodeRequest, request: Request):
    return await service_of(request).add_episode(body)


@guarded.post("/facts", response_model=EdgeResponse)
async def post_fact(body: FactRequest, request: Request):
    return await service_of(request).add_fact(body)


@guarded.post("/facts/{uuid}/confirm", response_model=EdgeResponse)
async def confirm_fact(uuid: str, body: VerdictRequest, request: Request):
    return await service_of(request).confirm(uuid, body.group_id)


@guarded.post("/facts/{uuid}/reject", response_model=EdgeResponse)
async def reject_fact(uuid: str, body: VerdictRequest, request: Request):
    return await service_of(request).reject(uuid, body.group_id)


@guarded.get("/graph", response_model=RawGraph)
async def get_graph(group_id: str, request: Request):
    return await service_of(request).graph(group_id)


@guarded.post("/search", response_model=SearchResponse)
async def post_search(body: SearchRequest, request: Request):
    return await service_of(request).search(body)


@guarded.delete("/groups/{group_id}")
async def delete_group(group_id: str, request: Request):
    await service_of(request).delete_group(group_id)
    return {"ok": True}


app.include_router(guarded)
