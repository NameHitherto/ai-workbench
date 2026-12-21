import base64
import json
import re
from collections.abc import Sequence
from pathlib import Path
from uuid import uuid4

from pydantic.alias_generators import to_camel

from ..tracing.recorder import write_json
from .state import ExperimentError, ItemSnapshot, Manifest, TaskRecord, now


def read_json(path: Path):
    return json.loads(path.read_bytes())


def camel_keys(data: dict) -> dict:
    return {to_camel(k): v for k, v in data.items()}


def response_data(data: dict) -> dict:
    return {
        "thinking": data.get("thinking", ""),
        "content": data.get("content", ""),
        "toolCalls": data.get("tool_calls", []),
    }


def raw_response(path: Path) -> dict:
    raw = path.read_bytes() if path.exists() else b""
    try:
        return {"encoding": "utf-8", "data": raw.decode("utf-8")}
    except UnicodeDecodeError:
        return {"encoding": "base64", "data": base64.b64encode(raw).decode("ascii")}


def read_blocks(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open("rb") as file:
        # An interrupted final append is not a committed block.
        return [json.loads(line) for line in file if line.endswith(b"\n")]


def round_trace(folder: Path, task: TaskRecord) -> dict:
    def optional(name: str):
        path = folder / name
        return read_json(path) if path.exists() else None

    response = optional("response.json") or {}
    return {
        "round": int(folder.name),
        "request": optional("request.json"),
        "rawResponse": raw_response(folder / "response.ndjson"),
        "response": response_data(response),
        "blocks": read_blocks(folder / "blocks.ndjson"),
        "usage": camel_keys(response.get("usage", {})),
        "timing": optional("timing.json"),
        "error": task.error or response.get("error"),
    }


class ExperimentStore:
    def __init__(self, root: Path, benchmark: str):
        self.benchmark = benchmark
        self.root = root / benchmark

    def create(
        self, config: dict, model: dict, templates: dict, items: Sequence[ItemSnapshot]
    ) -> Manifest:
        run = Manifest(benchmark=self.benchmark, run_id=uuid4().hex)
        directory = self.root / run.run_id
        write_json(directory / "config.json", config)
        write_json(directory / "model.json", model)
        write_json(directory / "templates.json", templates)
        write_json(directory / "items.json", [item.data() for item in items])
        for item in items:
            self.save_task(run, TaskRecord(item_id=item.item_id))
        # Publish the manifest only after all snapshots are durable.
        self.save_run(run)
        return run

    def save_run(self, run: Manifest):
        write_json(self.root / run.run_id / "manifest.json", run.data())

    def item_dir(self, run: Manifest, item_id: int) -> Path:
        return self.root / run.run_id / "items" / str(item_id)

    def save_task(self, run: Manifest, task: TaskRecord):
        write_json(self.item_dir(run, task.item_id) / "task.json", task.data())

    def load_task(self, run: Manifest, item_id: int) -> TaskRecord:
        return TaskRecord.model_validate(read_json(self.item_dir(run, item_id) / "task.json"))

    def review_group(self, run: Manifest, rated: set[int]) -> tuple[dict, list[dict], list[int]]:
        directory = self.root / run.run_id
        config = read_json(directory / "config.json")
        snapshots = read_json(directory / "items.json")
        if [item["itemId"] for item in snapshots] != config["experiment"]["itemIds"]:
            raise ExperimentError(500, "题组快照与实验配置不一致")
        succeeded = []
        failed = []
        for item in snapshots:
            task = self.load_task(run, item["itemId"])
            if task.item_id != item["itemId"] or task.status not in {
                "SUCCEEDED",
                "FAILED",
                "SKIPPED",
            }:
                raise ExperimentError(500, "实验任务记录异常")
            if task.status == "SUCCEEDED":
                succeeded.append(item)
            elif task.status == "FAILED":
                failed.append(task.item_id)
        expected = {item["itemId"] for item in succeeded}
        if not expected:
            raise ExperimentError(409, "本次实验没有成功执行的题目")
        if expected != rated:
            raise ExperimentError(
                422,
                "请为本次实验每道执行成功的题目提交一次评价",
                missingItemIds=sorted(expected - rated),
                unexpectedItemIds=sorted(rated - expected),
            )
        return config, succeeded, failed

    def review_content(self, run: Manifest, item_id: int) -> str:
        # A direct task has one round. Never reconstruct answers from display blocks.
        path = self.item_dir(run, item_id) / "rounds" / "001" / "response.json"
        response = read_json(path)
        if (
            not isinstance(response, dict)
            or response.get("error")
            or not isinstance(response.get("content"), str)
        ):
            raise ValueError("答题记录异常")
        return response["content"]

    def finished(self, run_id: str) -> Manifest:
        if not re.fullmatch("[0-9a-f]{32}", run_id):
            raise ExperimentError(404, "实验不存在")
        file = self.root / run_id / "manifest.json"
        if not file.is_file():
            raise ExperimentError(404, "实验不存在")
        run = Manifest.model_validate(read_json(file))
        if run.benchmark != self.benchmark or run.run_id != run_id:
            raise ExperimentError(404, "实验不属于当前基准")
        if not run.finished_at:
            raise ExperimentError(409, "实验尚未结束")
        return run

    def finish(self, run: Manifest, *, interrupted: bool = False, cancelled: bool = False):
        tasks = []
        for item in read_json(self.root / run.run_id / "items.json"):
            task = self.load_task(run, item["itemId"])
            if task.status == "RUNNING":
                task.complete("服务中断" if interrupted else "实验提前结束")
                self.save_task(run, task)
            elif task.status == "PENDING":
                task.status = "SKIPPED"
                task.finished_at = now()
                self.save_task(run, task)
            tasks.append(task)
        run.close(tasks, interrupted=interrupted, cancelled=cancelled)
        self.save_run(run)
        self._index(run)

    def _index(self, run: Manifest):
        write_json(self.root / "latest.json", {"benchmark": self.benchmark, "runId": run.run_id})

    def recover(self):
        """Also repair a crash between writing a closed manifest and the latest index."""
        latest = None
        for file in self.root.glob("*/manifest.json"):
            run = Manifest.model_validate(read_json(file))
            if run.benchmark != self.benchmark or run.run_id != file.parent.name:
                continue
            if not run.finished_at:
                self.finish(run, interrupted=True)
            if latest is None or run.finished_at > latest.finished_at:
                latest = run
        if latest:
            self._index(latest)

    def latest_trace(self) -> dict:
        index = self.root / "latest.json"
        if not index.is_file():
            raise ExperimentError(404, "没有已结束的实验")
        pointer = read_json(index)
        if pointer.get("benchmark") != self.benchmark:
            raise ExperimentError(404, "没有已结束的实验")
        run = self.finished(pointer["runId"])
        directory = self.root / run.run_id
        config = read_json(directory / "config.json")
        items = read_json(directory / "items.json")
        for item in items:
            task = self.load_task(run, item["itemId"])
            item.update(task.data())
            rounds = self.item_dir(run, task.item_id) / "rounds"
            item["rounds"] = [
                round_trace(folder, task)
                for folder in sorted(rounds.glob("[0-9]*"))
                if folder.name.isdecimal() and (folder / "response.ndjson").is_file()
            ]
        return {
            **run.data(),
            "config": config,
            "playback": config["playback"],
            "model": read_json(directory / "model.json"),
            "templates": read_json(directory / "templates.json"),
            "items": items,
        }
