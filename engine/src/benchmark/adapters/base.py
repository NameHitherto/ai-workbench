from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from ..config import Experiment
from ..experiments.state import ChoiceSnapshot, ItemSnapshot
from ..models.ollama.client import Ollama


class PreparedGroup(Protocol):
    """Only the adapter knows how to turn a frozen question into a graph input."""

    @property
    def snapshots(self) -> Sequence[ItemSnapshot]: ...

    @property
    def templates(self) -> dict: ...

    async def run(
        self,
        item_id: int,
        client: Ollama,
        digest: str,
        trace_dir: Path,
        emit: Callable[[dict], None],
    ) -> dict: ...


@dataclass(frozen=True)
class ReviewItem:
    snapshot: ChoiceSnapshot
    labels: list[str]
    gold_answer: str


class BenchmarkAdapter(Protocol):
    slug: str
    title: str

    def prepare_group(
        self, dsn: str, item_ids: list[int], inference: Experiment
    ) -> PreparedGroup: ...

    def review_items(self, dsn: str, snapshots: list[dict]) -> list[ReviewItem]: ...
