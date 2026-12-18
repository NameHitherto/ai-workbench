from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from ...config import Experiment
from ...models.ollama.client import Ollama
from ...tracing.recorder import Recorder
from .context import load_templates, template_key
from .direct import run_direct
from .items import LogiQA2Snapshot, Question
from .repository import load_items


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
