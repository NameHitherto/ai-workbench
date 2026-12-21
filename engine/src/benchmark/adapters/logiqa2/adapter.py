from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from ...config import Experiment
from ...models.ollama.client import Ollama
from ...tracing.recorder import Recorder
from ..base import ReviewItem
from .context import load_templates, template_key
from .direct import run_direct
from .items import LogiQA2Snapshot, Question
from .repository import load_items, load_targets


@dataclass(frozen=True)
class LogiQA2Group:
    snapshots: list[LogiQA2Snapshot]
    questions: dict[int, Question]
    templates: dict[str, dict[str, str]]
    inference: Experiment

    async def run(
        self,
        item_id: int,
        client: Ollama,
        digest: str,
        trace_dir: Path,
        emit: Callable[[dict], None],
    ) -> dict:
        question = self.questions[item_id]
        result, _ = await run_direct(
            question,
            self.inference,
            client,
            Recorder(trace_dir),
            templates=self.templates[template_key(question)],
            expected_digest=digest,
            emit=emit,
        )
        return result


class LogiQA2Adapter:
    slug = "logiqa2"
    title = "LogiQA2"

    def review_items(self, dsn: str, snapshots: list[dict]) -> list[ReviewItem]:
        items = [LogiQA2Snapshot.model_validate(data) for data in snapshots]
        targets = load_targets(dsn, items)
        result = []
        for item in items:
            labels = (
                item.options
                if item.task == "NLI"
                else [chr(65 + i) for i in range(len(item.options))]
            )
            target = targets[item.item_id]
            if target not in labels:
                raise ValueError(f"题目 {item.item_id} 标准答案无效")
            result.append(ReviewItem(item, labels, target))
        return result

    def prepare_group(self, dsn: str, item_ids: list[int], inference: Experiment) -> LogiQA2Group:
        items = load_items(dsn, item_ids)
        questions = {item.question.id: item.question for item in items}
        templates = {}
        for question in questions.values():
            key = template_key(question)
            if key not in templates:
                templates[key] = load_templates(inference.agent.prompt, question)
        return LogiQA2Group(
            [LogiQA2Snapshot.from_item(item) for item in items],
            questions,
            templates,
            inference,
        )
