from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Path, Query
from pydantic import Field, field_validator
from starlette.responses import StreamingResponse

from ..eeg.jobs import tail
from ..eeg.service import EEGService
from ..experiments.state import ExperimentError, ParticipantId, Record
from .routes import API_PREFIX, check_origin
from .schemas import Result

Id = Annotated[str, Path(pattern=r"^[a-f0-9]{32}$")]


class Check(Record, extra="forbid"):
    install_dir: str = Field(min_length=3, max_length=512)
    mode: Literal["inspect", "trial"] = "inspect"
    confirm_cap_for: str | None = Field(default=None, min_length=1, max_length=128)


class Launch(Record, extra="forbid"):
    install_dir: str = Field(min_length=3, max_length=512)


class Recording(Record, extra="forbid"):
    participant_id: ParticipantId
    request_id: str | None = Field(default=None, min_length=1, max_length=100)


class Calibration(Record, extra="forbid"):
    participant_id: ParticipantId
    seconds: int = Field(default=60, ge=10, le=300, multiple_of=2)


class Analysis(Record, extra="forbid"):
    participant_id: ParticipantId
    calibration_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    models: list[Literal["classic", "labram", "cbramod"]] = Field(min_length=1, max_length=3)

    @field_validator("models")
    @classmethod
    def unique(cls, models):
        if len(set(models)) != len(models):
            raise ValueError("模型不可重复")
        return models


def eeg_router(service: EEGService):
    router = APIRouter(
        prefix=API_PREFIX + "/eeg",
        tags=["脑电采集与走神分析"],
        dependencies=[Depends(check_origin)],
    )

    @router.post("/check", summary="检查采集系统，trial 会短时试录")
    async def check(body: Check) -> Result[dict]:
        return Result(data=await service.check(body.install_dir, body.mode, body.confirm_cap_for))

    @router.post("/launch", summary="启动指定安装目录的 Neusen W 采集系统")
    async def launch(body: Launch) -> Result[dict]:
        return Result(data=await service.launch(body.install_dir))

    @router.get("/status", summary="设备、录制、校准与分析状态")
    async def status() -> Result[dict]:
        return Result(data=service.status())

    @router.post("/recordings", summary="开始 Neusen 录制")
    async def record(body: Recording) -> Result[dict]:
        return Result(data=await service.start_record(body.participant_id, body.request_id))

    @router.post("/recordings/{recordingId}/stop", summary="停止指定录制并核验 BDF")
    async def stop_record(recordingId: Id) -> Result[dict]:
        return Result(data=await service.stop_record(recordingId))

    @router.post("/calibrations", summary="采集并拟合当前被试 ICA")
    async def calibrate(body: Calibration) -> Result[dict]:
        return Result(data=await service.calibrate(body.participant_id, body.seconds))

    @router.post("/analyses", summary="启动独立走神分析任务")
    async def analyze(body: Analysis) -> Result[dict]:
        return Result(
            data=await service.analyze(body.participant_id, body.calibration_id, body.models)
        )

    @router.post("/analyses/{analysisId}/stop", summary="停止分析，保留录制与历史事件")
    async def stop_analysis(analysisId: Id) -> Result[dict]:
        async with service.lock:
            job = service.analysis
            if not job or job.id != analysisId:
                raise ExperimentError(404, "分析标识不存在")
            await job.stop()
            return Result(data=job.state)

    @router.get(
        "/analyses/{analysisId}/events",
        summary="订阅或续传分析事件",
        response_class=StreamingResponse,
        responses={200: {"content": {"text/event-stream": {}}}},
    )
    async def events(
        analysisId: Id,
        after: int = Query(default=0, ge=0),
        last_event_id: int = Header(default=0, ge=0),
    ):
        path = service.root / "analysis" / analysisId / "events.jsonl"
        if not path.is_file():
            raise ExperimentError(404, "分析标识不存在")
        job = service.analysis
        if job and job.id != analysisId:
            job = None
        return StreamingResponse(
            tail(path, job, max(after, last_event_id)),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @router.post("/internal/poll", include_in_schema=False)
    async def poll(authorization: str = Header(default="")):
        service.control.authenticate(authorization)
        return {"task": await service.control.poll()}

    @router.post("/internal/reply/{requestId}", include_in_schema=False)
    async def reply(requestId: Id, body: dict, authorization: str = Header(default="")):
        service.control.authenticate(authorization)
        service.control.complete(requestId, body)
        return {"ok": True}

    return router
