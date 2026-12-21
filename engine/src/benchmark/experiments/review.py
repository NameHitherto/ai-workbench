import asyncio
from pathlib import Path
from typing import Literal
from uuid import uuid4

import httpx
import psycopg
from pydantic import ValidationError

from ..adapters.base import BenchmarkAdapter, ReviewItem
from ..evaluation.extraction import ChoiceExtractor
from ..models.ollama.client import Ollama
from ..tracing.recorder import write_json
from .state import ChoiceSnapshot, ExperimentError, Manifest, Record
from .storage import ExperimentStore


class Disagreement(ChoiceSnapshot):
    gold_answer: str
    model_answer: str
    model_correct: bool
    participant_correct: bool


class Unresolved(Record):
    item_id: int
    reason: Literal[
        "TASK_FAILED", "INVALID_RECORD", "EMPTY_CONTENT", "UNKNOWN", "EXTRACTION_FAILED"
    ]


class ReviewResult(Record):
    run_id: str
    review_id: str
    reviewed_count: int = 0
    disagreements: list[Disagreement]
    unresolved: list[Unresolved]


def load_review(
    store: ExperimentStore, adapter: BenchmarkAdapter, dsn: str | None, run_id: str, rated: set[int]
) -> tuple[Manifest, dict, list[ReviewItem], list[int]]:
    try:
        run = store.finished(run_id)
        config, snapshots, failed = store.review_group(run, rated)
    except (ValueError, KeyError, TypeError, OSError) as exc:
        raise ExperimentError(500, "实验快照或任务记录异常") from exc

    try:
        if not dsn:
            raise psycopg.OperationalError()
        items = adapter.review_items(dsn, snapshots)
    except psycopg.Error as exc:
        raise ExperimentError(503, "标准答案读取失败，请检查题库连接及只读权限") from exc
    except ValidationError as exc:
        raise ExperimentError(500, "题目快照异常") from exc
    except ValueError as exc:
        raise ExperimentError(409, str(exc)) from exc
    return run, config, items, failed


async def create_extractor(client: Ollama, config: dict, directory: Path) -> ChoiceExtractor:
    try:
        name = config.get("review", {}).get("model") or config["model"]["name"]
        timeout = config["runtime"]["timeoutSeconds"]
        return await ChoiceExtractor.create(client, name, timeout, directory)
    except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise ExperimentError(503, "无法初始化本机答案提取模型") from exc


async def review_run(
    store: ExperimentStore,
    adapter: BenchmarkAdapter,
    client: Ollama,
    dsn: str | None,
    run_id: str,
    ratings: dict[int, bool],
) -> ReviewResult:
    run, config, items, failed = await asyncio.to_thread(
        load_review, store, adapter, dsn, run_id, set(ratings)
    )
    result = ReviewResult(
        run_id=run_id,
        review_id=uuid4().hex,
        disagreements=[],
        unresolved=[Unresolved(item_id=i, reason="TASK_FAILED") for i in failed],
    )
    directory = store.run_dir(run) / "reviews" / result.review_id
    write_json(directory / "ratings.json", ratings)
    extractor = None
    for item in items:
        question = item.snapshot
        item_id = question.item_id
        try:
            content = await asyncio.to_thread(store.review_content, run, item_id)
        except (OSError, TypeError, ValueError):
            result.unresolved.append(Unresolved(item_id=item_id, reason="INVALID_RECORD"))
            continue
        if not content.strip():
            result.unresolved.append(Unresolved(item_id=item_id, reason="EMPTY_CONTENT"))
            continue

        if extractor is None:
            extractor = await create_extractor(client, config, directory)
        try:
            index = await extractor.extract(question.options, content, directory / str(item_id))
        except (TimeoutError, httpx.HTTPError, ValueError):
            result.unresolved.append(Unresolved(item_id=item_id, reason="EXTRACTION_FAILED"))
            continue
        if index is None:
            result.unresolved.append(Unresolved(item_id=item_id, reason="UNKNOWN"))
            continue

        answer = item.labels[index]
        correct = answer == item.gold_answer
        result.reviewed_count += 1
        if correct != ratings[item_id]:
            result.disagreements.append(
                Disagreement(
                    item_id=item_id,
                    context=question.context,
                    question=question.question,
                    options=question.options,
                    gold_answer=item.gold_answer,
                    model_answer=answer,
                    model_correct=correct,
                    participant_correct=ratings[item_id],
                )
            )
    write_json(directory / "result.json", result.data())
    return result
