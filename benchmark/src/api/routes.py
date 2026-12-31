import asyncio
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Path, Request

from ..experiments.review import ReviewResult
from ..experiments.service import ExperimentService
from ..experiments.state import RUN_ID_PATTERN, ExperimentError, Manifest
from .schemas import (
    ExperimentTrace,
    FinishRequest,
    ItemTrace,
    ParticipantRequest,
    PreparedExperiment,
    PreparedItem,
    Result,
    ReviewRequest,
    StartedExperiment,
)
from .streaming import TaskStream


async def check_origin(request: Request):
    origin = request.headers.get("origin")
    if (
        origin
        and origin not in request.app.state.origins
        and origin != str(request.base_url).rstrip("/")
    ):
        raise ExperimentError(403, "请求来源不在允许列表中")


API_PREFIX = "/engine/api/v1"
RunId = Annotated[str, Path(pattern=RUN_ID_PATTERN)]


def experiment_router(
    engine: ExperimentService, prepared_item: type[PreparedItem], item_trace: type[ItemTrace]
) -> APIRouter:
    # Only registered slugs become routes. Request paths never select files or modules.
    router = APIRouter(
        prefix=f"{API_PREFIX}/benchmarks/{engine.adapter.slug}/experiments",
        tags=[engine.adapter.title],
        dependencies=[Depends(check_origin)],
        responses={code: {"model": Result[dict | None]} for code in (403, 404, 409, 422, 500, 503)},
    )

    @router.post(
        "/prepare", summary="实验准备", response_model=Result[PreparedExperiment[prepared_item]]
    )
    async def prepare(body: ParticipantRequest):
        """绑定被试，准备题组并预加载本机 Ollama 模型。就绪后调用 start 开始实验。"""
        return {"data": await engine.prepare(body.participant_id)}

    @router.post("/{runId}/start", summary="核对被试并开始实验")
    async def start(runId: RunId, body: ParticipantRequest) -> Result[StartedExperiment]:
        participant_id = await engine.start(runId, body.participant_id)
        return Result(data=StartedExperiment(run_id=runId, participant_id=participant_id))

    @router.post(
        "/{runId}/items/{itemId}/execute",
        summary="执行一道题并发送段落级 SSE",
        response_class=TaskStream,
        status_code=200,
        responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}}},
    )
    async def execute(runId: RunId, itemId: Annotated[int, Path(gt=0)]) -> TaskStream:
        """只把 block 放入播放队列。task_completed 表示推理结束，error 表示失败。"""
        return TaskStream(engine.execute(runId, itemId))

    @router.post("/{runId}/finish", summary="结束实验，可提前结束")
    async def finish(
        runId: RunId,
        body: Annotated[FinishRequest | None, Body()] = None,
    ) -> Result[Manifest]:
        return Result[Manifest](data=await engine.finish(runId, eeg=body.eeg if body else None))

    @router.post("/{runId}/review", summary="复核已结束实验的被试评价")
    async def review(runId: RunId, body: ReviewRequest) -> Result[ReviewResult]:
        """提交所有执行成功题目的评价。逐题独立提取答案后，返回异议和无法判定的题目。"""
        ratings = {item.item_id: item.participant_correct for item in body.items}
        return Result[ReviewResult](data=await engine.review(runId, ratings))

    @router.get(
        "/latest/trace",
        summary="查询本基准最近已结束实验的完整轨迹",
        response_model=Result[ExperimentTrace[item_trace]],
    )
    async def latest():
        return {"data": await asyncio.to_thread(engine.store.latest_trace)}

    return router
