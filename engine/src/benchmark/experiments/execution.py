import asyncio
import json
import logging
from time import perf_counter

from ..adapters.base import PreparedGroup
from ..models.ollama.client import Ollama
from ..responses.events import ResponseBlock, normalize
from ..responses.pipeline import ResponsePipeline
from ..tracing.recorder import write_json
from .config import ExperimentSettings, Playback
from .state import Manifest, TaskRecord, now
from .storage import ExperimentStore, camel_keys, read_json, response_data

logger = logging.getLogger(__name__)


class PlaybackClock:
    """Track the simulated player from task start, including accumulated stalls."""

    def __init__(self, playback: Playback):
        self.started = perf_counter()
        self.deadline_ms = playback.question_seconds * 1000
        self.duration_ms = playback.block_seconds * 1000
        self.previous_ms = None
        self.first_ms = None
        self.wait_count = 0
        self.wait_ms = 0
        self.count = 0

    def mark(self, ready_ms: float) -> dict:
        delay = max(0, ready_ms - self.deadline_ms)
        self.wait_count += int(delay > 0)
        self.wait_ms += delay
        self.deadline_ms += delay + self.duration_ms
        self.count += 1
        if self.first_ms is None:
            self.first_ms = ready_ms
        interval = None if self.previous_ms is None else round(ready_ms - self.previous_ms, 2)
        self.previous_ms = ready_ms
        return {"blockIndex": self.count, "readyMs": ready_ms, "intervalMs": interval}

    def elapsed_ms(self):
        return round((perf_counter() - self.started) * 1000, 2)

    def summary(self, usage: dict) -> dict:
        tokens, duration = usage.get("eval_count"), usage.get("eval_duration")
        return {
            "elapsedMs": self.elapsed_ms(),
            "firstChunkMs": usage.get("first_chunk_ms"),
            "firstBlockMs": self.first_ms,
            "blockCount": self.count,
            "waitCount": self.wait_count,
            "waitMs": round(self.wait_ms, 2),
            "tokensPerSecond": round(tokens * 1e9 / duration, 2)
            if tokens is not None and duration
            else None,
        }


class Execution:
    """The producer has its own task so a disconnected SSE consumer can cancel and join it."""

    def __init__(
        self, store: ExperimentStore, run: Manifest, item_id: int, settings: ExperimentSettings
    ):
        self.store = store
        self.run = run
        self.task = TaskRecord(item_id=item_id, status="RUNNING", started_at=now())
        self.events: asyncio.Queue[dict] = asyncio.Queue()
        self.clock = PlaybackClock(settings.playback)
        self.pipeline = ResponsePipeline(settings.response)
        self.round = 1
        self.folder = store.item_dir(run, item_id) / "rounds" / f"{self.round:03d}"
        self.cancel_reason: str | None = None
        self.worker: asyncio.Task | None = None
        self.started = False

    def send(self, kind: str, **values):
        event = {"type": kind, "itemId": self.task.item_id, **values}
        if kind == "block":
            with (self.folder / "blocks.ndjson").open("ab") as file:
                file.write((json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8"))
        self.events.put_nowait(event)

    def emit_blocks(self, blocks: list[ResponseBlock]):
        for block in blocks:
            timing = self.clock.mark(self.clock.elapsed_ms())
            metadata = {}
            if block.tool_call is not None:
                metadata["toolCall"] = block.tool_call
            if block.separator_before is not None:
                metadata["separatorBefore"] = block.separator_before
                metadata["splitReason"] = block.split_reason
            self.send(
                "block",
                round=self.round,
                channel=block.channel,
                text=block.text,
                charCount=len(block.text),
                **timing,
                **metadata,
            )

    def on_graph_event(self, event: dict):
        if event["type"] == "round_started":
            self.send("round_started", round=self.round)
        elif event["type"] in ("thinking", "content", "tool_calls"):
            self.emit_blocks(self.pipeline.feed(normalize(event)))

    async def cancel(self, reason: str):
        if not self.worker or self.worker.done():
            return
        if not self.cancel_reason:
            self.cancel_reason = reason
            # Cancelling before the first coroutine step would skip the cleanup below.
            if self.started:
                self.worker.cancel()
        await asyncio.shield(self.worker)

    def launch(self, group: PreparedGroup, client: Ollama, digest: str):
        self.store.save_task(self.run, self.task)
        self.run.status = "RUNNING"
        self.store.save_run(self.run)
        self.worker = asyncio.create_task(self._execute(group, client, digest))

    async def _execute(self, group: PreparedGroup, client: Ollama, digest: str):
        self.started = True
        self.send("task_started")
        error = None
        result = {}
        try:
            if self.cancel_reason:
                raise asyncio.CancelledError
            result = await group.run(
                self.task.item_id, client, digest, self.folder, self.on_graph_event
            )
            error = result["error"]
            if not error:
                self.emit_blocks(self.pipeline.finish())
        except asyncio.CancelledError:
            error = self.cancel_reason or "推理已取消"
            partial = self.folder / "response.json"
            try:
                result = read_json(partial)
            except FileNotFoundError:
                # The client can disconnect before the model node even starts.
                result = {}
            except (OSError, ValueError):
                logger.exception("无法读取已取消任务的部分响应")
        except Exception:
            logger.exception("单题推理失败，题目 %s", self.task.item_id)
            error = "单题推理异常，请检查引擎日志"

        usage = result.get("usage", {})
        timing = self.clock.summary(usage)
        self.run.status = "READY"
        try:
            if self.folder.exists():
                write_json(self.folder / "timing.json", timing)
        except OSError:
            logger.exception("保存计时信息失败")
            error = "保存计时信息失败"
        self.task.complete(error)
        try:
            self.store.save_task(self.run, self.task)
            self.store.save_run(self.run)
        except OSError:
            logger.exception("保存实验轨迹失败")
            error = "保存实验轨迹失败"
        if error:
            self.send("error", round=self.round, message=error)
        else:
            self.send(
                "round_completed",
                round=self.round,
                **response_data(result),
                usage=camel_keys(usage),
                timing=timing,
            )
            self.send("task_completed", status=self.task.status)
