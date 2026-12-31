import json
import re
from collections.abc import Sequence
from pathlib import Path
from uuid import uuid4

from ..tracing.recorder import write_json
from .rounds import records, round_traces
from .state import (
    RUN_ID_PATTERN,
    EegExperimentLog,
    ExperimentError,
    ItemSnapshot,
    Manifest,
    TaskRecord,
    now,
)


def read_json(path: Path):
    return json.loads(path.read_bytes())


class ExperimentStore:
    def __init__(self, root: Path, benchmark: str):
        self.benchmark = benchmark
        self.root = root / benchmark
        self._directories: dict[str, Path] = {}

    def run_dir(self, run: Manifest) -> Path:
        return self.root / run.participant_id / run.run_id

    def create(
        self,
        participant_id: str,
        config: dict,
        model: dict,
        templates: dict,
        items: Sequence[ItemSnapshot],
    ) -> Manifest:
        created = now()
        stamp = created.astimezone().strftime("%Y%m%d-%H%M%S")
        while True:
            run_id = f"{stamp}-{uuid4().hex[:8]}"
            if run_id in self._directories:
                continue
            run = Manifest(
                benchmark=self.benchmark,
                participant_id=participant_id,
                run_id=run_id,
                started_at=created,
            )
            directory = self.run_dir(run)
            parent = directory.parent
            if parent.is_symlink() or parent.is_junction():
                raise ExperimentError(422, "被试目录不能是链接")
            if parent.exists() and parent.resolve().name != run.participant_id:
                raise ExperimentError(422, "请核对被试 ID 大小写")
            try:
                directory.mkdir(parents=True)
                break
            except FileExistsError:
                continue
        write_json(directory / "config.json", config)
        write_json(directory / "model.json", model)
        write_json(directory / "templates.json", templates)
        write_json(directory / "items.json", [item.data() for item in items])
        for item in items:
            self.save_task(run, TaskRecord(item_id=item.item_id))
        # Publish the manifest only after all snapshots are durable.
        self.save_run(run)
        self._directories[run_id] = directory
        return run

    def save_run(self, run: Manifest):
        write_json(self.run_dir(run) / "manifest.json", run.data())

    def item_dir(self, run: Manifest, item_id: int) -> Path:
        return self.run_dir(run) / "items" / str(item_id)

    def save_task(self, run: Manifest, task: TaskRecord):
        write_json(self.item_dir(run, task.item_id) / "task.json", task.data())

    def load_task(self, run: Manifest, item_id: int) -> TaskRecord:
        return TaskRecord.model_validate(read_json(self.item_dir(run, item_id) / "task.json"))

    def review_group(self, run: Manifest, rated: set[int]) -> tuple[dict, list[dict], list[int]]:
        directory = self.run_dir(run)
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
        # Review the last model answer, never display blocks or hidden thinking.
        folder = self.item_dir(run, item_id)
        requests = records(folder / "requests.jsonl", require_complete=True)
        responses = records(folder / "responses.jsonl", require_complete=True)
        answer = None
        for number, (request, response) in enumerate(zip(requests, responses, strict=True), 1):
            if request.get("round") != number or response.get("round") != number:
                raise ValueError("答题轮次不一致")
            if response.get("error"):
                raise ValueError("答题记录异常")
            answer = response.get("content")
        if not isinstance(answer, str):
            raise TypeError("缺少答题正文")
        return answer

    def finished(self, run_id: str) -> Manifest:
        if run_id not in self._directories:
            raise ExperimentError(404, "实验不存在")
        file = self._directories[run_id] / "manifest.json"
        if not file.is_file():
            raise ExperimentError(404, "实验不存在")
        run = Manifest.model_validate(read_json(file))
        if (
            run.benchmark != self.benchmark
            or run.run_id != run_id
            or run.participant_id != file.parent.parent.name
        ):
            raise ExperimentError(404, "实验不属于当前基准")
        if not run.finished_at:
            raise ExperimentError(409, "实验尚未结束")
        return run

    def finish(
        self,
        run: Manifest,
        *,
        interrupted: bool = False,
        cancelled: bool = False,
        eeg: EegExperimentLog | None = None,
    ):
        tasks = []
        for item in read_json(self.run_dir(run) / "items.json"):
            task = self.load_task(run, item["itemId"])
            if task.status == "RUNNING":
                task.complete("服务中断" if interrupted else "实验提前结束")
                self.save_task(run, task)
            elif task.status == "PENDING":
                task.status = "SKIPPED"
                task.finished_at = now()
                self.save_task(run, task)
            tasks.append(task)
        if eeg is not None:
            run.eeg = eeg
        run.close(tasks, interrupted=interrupted, cancelled=cancelled)
        self.save_run(run)
        self._index(run)

    def _index(self, run: Manifest):
        write_json(
            self.root / "latest.json",
            {"benchmark": self.benchmark, "participantId": run.participant_id, "runId": run.run_id},
        )

    def recover(self):
        """Also repair a crash between writing a closed manifest and the latest index."""
        latest = None
        self._directories.clear()
        for file in self.root.glob("*/*/manifest.json"):
            if any(
                path.is_symlink() or path.is_junction()
                for path in (file.parent, file.parent.parent)
            ):
                continue
            if not re.fullmatch(RUN_ID_PATTERN, file.parent.name):
                continue
            run = Manifest.model_validate(read_json(file))
            if (
                run.benchmark != self.benchmark
                or run.run_id != file.parent.name
                or run.participant_id != file.parent.parent.name
            ):
                continue
            if run.run_id in self._directories:
                raise ValueError(f"重复的实验 ID: {run.run_id}")
            self._directories[run.run_id] = file.parent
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
        if pointer.get("participantId") != run.participant_id:
            raise ExperimentError(404, "最近实验的被试 ID 不一致")
        directory = self.run_dir(run)
        config = read_json(directory / "config.json")
        items = read_json(directory / "items.json")
        for item in items:
            task = self.load_task(run, item["itemId"])
            item.update(task.data())
            try:
                item["rounds"] = round_traces(self.item_dir(run, task.item_id), task)
            except (KeyError, TypeError, ValueError) as exc:
                raise ExperimentError(500, "单题轨迹记录异常", itemId=task.item_id) from exc
        return {
            **run.data(),
            "config": config,
            "playback": config["playback"],
            "model": read_json(directory / "model.json"),
            "templates": read_json(directory / "templates.json"),
            "items": items,
        }
