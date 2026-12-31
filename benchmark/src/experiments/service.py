import asyncio
from dataclasses import dataclass
from pathlib import Path
from time import perf_counter

import httpx
import psycopg
from pydantic import ValidationError

from ..adapters.base import BenchmarkAdapter, PreparedGroup
from ..models.ollama.client import Ollama
from .config import ExperimentSettings
from .execution import Execution
from .review import ReviewResult, review_run
from .rounds import camel_keys
from .state import EegExperimentLog, ExperimentError, Manifest, now
from .storage import ExperimentStore


@dataclass
class ActiveExperiment:
    run: Manifest
    settings: ExperimentSettings
    group: PreparedGroup
    item_ids: frozenset[int]
    digest: str
    execution: Execution | None = None


class ExperimentService:
    """One service owns the lifecycle and transition lock of one registered benchmark."""

    def __init__(
        self, adapter: BenchmarkAdapter, path: Path, client: Ollama, dsn: str | None, root: Path
    ):
        self.adapter = adapter
        self.path = path
        self.client = client
        self.dsn = dsn
        self.store = ExperimentStore(root, adapter.slug)
        self.active: ActiveExperiment | None = None
        self.transition = asyncio.Lock()
        self.review_lock = asyncio.Lock()

    async def review(self, run_id: str, ratings: dict[int, bool]) -> ReviewResult:
        if self.review_lock.locked():
            raise ExperimentError(409, "正在复核实验，请稍后再试")
        async with self.review_lock:
            return await review_run(
                self.store, self.adapter, self.client, self.dsn, run_id, ratings
            )

    async def prepare(self, participant_id: str) -> dict:
        if self.transition.locked():
            raise ExperimentError(409, "正在准备或结束实验")
        async with self.transition:
            if self.active:
                raise ExperimentError(409, "请先结束当前实验", runId=self.active.run.run_id)
            return await self._prepare(participant_id)

    async def _prepare(self, participant_id: str) -> dict:
        health = {}
        try:
            settings, inference = ExperimentSettings.load(self.path)
        except (OSError, ValueError) as exc:
            raise ExperimentError(
                422, f"实验配置无效，{exc}", stage="config", health=health
            ) from exc

        try:
            if not self.dsn:
                raise psycopg.OperationalError()
            group = await asyncio.to_thread(
                self.adapter.prepare_group, self.dsn, settings.experiment.item_ids, inference
            )
        except (psycopg.errors.UndefinedTable, psycopg.errors.InsufficientPrivilege) as exc:
            health.update(database="UP", dataset="INVALID")
            message = (
                "题库未就绪，请先启动 interview-guide 初始化题库并导入数据集"
                if isinstance(exc, psycopg.errors.UndefinedTable)
                else "题库只读权限不足，请重新执行根目录的题库授权"
            )
            raise ExperimentError(503, message, stage="dataset", health=health) from exc
        except psycopg.Error as exc:
            health["database"] = "DOWN"
            raise ExperimentError(
                503,
                "题库读取失败，请检查 BENCHMARK_DATABASE_URL、连接及只读权限",
                stage="database",
                health=health,
            ) from exc
        except (OSError, UnicodeError) as exc:
            health.update(database="UP", dataset="READY")
            raise ExperimentError(422, "无法加载提示词", stage="templates", health=health) from exc
        except ValueError as exc:
            health.update(database="UP", dataset="INVALID")
            message = "题库字段不符合契约" if isinstance(exc, ValidationError) else str(exc)
            raise ExperimentError(422, message, stage="dataset", health=health) from exc

        health.update(database="UP", dataset="READY")

        try:
            model = await self.client.describe(inference.model)
        except httpx.HTTPError as exc:
            health["ollama"] = "DOWN"
            raise ExperimentError(503, "Ollama 服务不可用", stage="ollama", health=health) from exc
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            health.update(ollama="UP", model="UNAVAILABLE")
            message = str(exc) if isinstance(exc, ValueError) else "模型信息不完整"
            raise ExperimentError(422, message, stage="model", health=health) from exc
        health.update(ollama="UP", model="AVAILABLE")

        preload_started = perf_counter()
        try:
            await self.client.preload(model["name"], inference.runtime.timeout_seconds)
        except (TimeoutError, httpx.HTTPError, ValueError) as exc:
            health["preload"] = "FAILED"
            timed_out = isinstance(exc, (TimeoutError, httpx.TimeoutException))
            message = "Ollama 模型预加载超时" if timed_out else "Ollama 模型预加载失败"
            raise ExperimentError(503, message, stage="preload", health=health) from exc
        health["preload"] = "READY"
        model["preloadMs"] = round((perf_counter() - preload_started) * 1000, 2)

        config = {
            name: camel_keys(data)
            for name, data in (settings.model_dump() | inference.model_dump()).items()
        }
        try:
            run = self.store.create(participant_id, config, model, group.templates, group.snapshots)
        except OSError as exc:
            raise ExperimentError(500, "无法保存实验快照", stage="storage", health=health) from exc
        self.active = ActiveExperiment(
            run,
            settings,
            group,
            frozenset(item.item_id for item in group.snapshots),
            model["digest"],
        )
        return {
            "runId": run.run_id,
            "participantId": run.participant_id,
            "benchmark": run.benchmark,
            "status": run.status,
            "health": health,
            "model": {key: model[key] for key in ("name", "digest", "preloadMs")},
            "playback": config["playback"],
            "items": [{**item.data(), "status": "PENDING"} for item in group.snapshots],
        }

    def _require_active(self, run_id: str) -> ActiveExperiment:
        active = self.active
        if not active or active.run.run_id != run_id:
            self.store.finished(run_id)
            raise ExperimentError(409, "实验已结束")
        return active

    async def start(self, run_id: str, participant_id: str) -> str:
        async with self.transition:
            active = self._require_active(run_id)
            current = active.run.participant_id
            if current != participant_id:
                raise ExperimentError(409, "被试 ID 与准备实验时不一致")
            if active.run.participant_started_at is not None:
                return current
            if active.run.status != "READY":
                raise ExperimentError(409, "实验尚未就绪")
            # 写入失败时，内存中的原清单仍然禁止执行题目。
            started = active.run.model_copy(update={"participant_started_at": now()})
            self.store.save_run(started)
            active.run = started
            return participant_id

    def execute(self, run_id: str, item_id: int) -> Execution:
        if self.transition.locked():
            raise ExperimentError(409, "实验状态正在切换")
        active = self._require_active(run_id)
        if active.run.participant_started_at is None:
            raise ExperimentError(409, "请先开始实验")
        if active.run.status != "READY":
            raise ExperimentError(409, "已有题目正在执行")
        if item_id not in active.item_ids:
            raise ExperimentError(404, "题目不在本次实验中")
        if self.store.load_task(active.run, item_id).status != "PENDING":
            raise ExperimentError(409, "题目已执行，如需重跑请新建实验")
        execution = Execution(self.store, active.run, item_id, active.settings)
        execution.launch(active.group, self.client, active.digest)
        active.execution = execution
        return execution

    async def finish(
        self,
        run_id: str,
        *,
        interrupted: bool = False,
        eeg: EegExperimentLog | None = None,
    ) -> dict:
        async with self.transition:
            active = self.active
            if not active or active.run.run_id != run_id:
                return self.store.finished(run_id).data()
            cancelled = active.run.status == "RUNNING"
            if cancelled and active.execution:
                await active.execution.cancel("服务中断" if interrupted else "实验提前结束")
            self.store.finish(active.run, interrupted=interrupted, cancelled=cancelled, eeg=eeg)
            self.active = None
            return active.run.data()
