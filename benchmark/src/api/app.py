import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from ..adapters.base import BenchmarkAdapter
from ..adapters.logiqa2.adapter import LogiQA2Adapter
from ..adapters.logiqa2.items import LogiQA2Snapshot
from ..config import ROOT
from ..eeg.service import EEGService
from ..experiments.service import ExperimentService
from ..experiments.state import ExperimentError
from ..models.ollama.client import Ollama
from .eeg import eeg_router
from .routes import experiment_router
from .schemas import ItemTrace, PreparedItem


class LogiQA2PreparedItem(LogiQA2Snapshot, PreparedItem):
    pass


class LogiQA2ItemTrace(LogiQA2Snapshot, ItemTrace):
    pass


def create_app(config: Path | None, client: Ollama, dsn: str | None, root: Path) -> FastAPI:
    services: dict[str, ExperimentService] = {}
    eeg = EEGService(root.parent / "eeg", ROOT / "configs/eeg/local")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        for service in services.values():
            service.store.recover()
        try:
            yield
        finally:
            await eeg.close()
            for service in services.values():
                if service.active:
                    await service.finish(service.active.run.run_id, interrupted=True)

    app = FastAPI(title="Benchmark 实验引擎", version="1.0", lifespan=lifespan)
    app.state.services = services
    app.state.eeg = eeg
    app.include_router(eeg_router(eeg))
    origins = os.getenv("BENCHMARK_CORS_ORIGINS", "http://localhost:5174,http://127.0.0.1:5174")
    app.state.origins = [origin.strip() for origin in origins.split(",") if origin.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app.state.origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )

    @app.exception_handler(ExperimentError)
    async def experiment_error(request: Request, exc: ExperimentError):
        return JSONResponse(
            {"code": exc.code, "message": str(exc), "data": exc.data}, status_code=exc.code
        )

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError):
        if request.url.path.startswith("/engine/api/v1/eeg/"):
            fields = [".".join(map(str, e["loc"][1:])) for e in exc.errors()]
            return JSONResponse(
                {"code": 422, "message": "脑电请求参数无效", "data": {"fields": fields}},
                status_code=422,
            )
        message = "实验 ID 或题目 ID 格式错误"
        if any(error["loc"][0] == "body" for error in exc.errors()):
            if request.url.path.endswith(("/prepare", "/start")):
                message = "participantId 须为 1–64 位字母、数字、下划线或短横线，以英文字母或数字开头，不能使用系统保留名称"
            elif request.url.path.endswith("/finish"):
                message = "实验结束附加的脑电日志参数无效"
            else:
                message = "请提交非空 items 列表，每项包含不重复的正整数 itemId 和布尔值 participantCorrect"
        return JSONResponse({"code": 422, "message": message, "data": None}, status_code=422)

    @app.exception_handler(404)
    async def unknown_endpoint(request: Request, exc: Exception):
        return JSONResponse(
            {"code": 404, "message": "未注册的基准或接口", "data": None}, status_code=404
        )

    @app.exception_handler(OSError)
    async def storage_error(request: Request, exc: OSError):
        return JSONResponse(
            {"code": 500, "message": "实验记录读写失败", "data": None}, status_code=500
        )

    def register(
        adapter: BenchmarkAdapter,
        prepared_item: type[PreparedItem],
        item_trace: type[ItemTrace],
        override: Path | None = None,
    ):
        if adapter.slug in services:
            raise ValueError(f"基准重复注册，{adapter.slug}")
        path = override or ROOT / "configs" / adapter.slug / "experiment.toml"
        service = ExperimentService(adapter, path, client, dsn, root)
        services[adapter.slug] = service
        app.include_router(experiment_router(service, prepared_item, item_trace))

    register(LogiQA2Adapter(), LogiQA2PreparedItem, LogiQA2ItemTrace, config)
    return app
