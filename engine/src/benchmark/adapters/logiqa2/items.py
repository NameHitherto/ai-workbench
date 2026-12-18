from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from ...experiments.state import ItemSnapshot


class Question(BaseModel):
    """Only these fields may cross the boundary into the graph."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    id: int
    task: Literal["MRC", "NLI"]
    language: Literal["zh", "en"]
    context: str | None
    question: str
    options: list[str] = Field(min_length=2, max_length=26)


class Item(BaseModel):
    question: Question
    dataset_id: int
    split: str
    source_id: str
    content_hash: str
    content_sha256: str


class LogiQA2Snapshot(ItemSnapshot):
    task: str
    language: str
    context: str | None
    question: str
    options: list[str]
    dataset_id: int
    split: str
    source_id: str
    item_hash: str
    dataset_hash: str

    @classmethod
    def from_item(cls, item: Item) -> "LogiQA2Snapshot":
        return cls(
            item_id=item.question.id,
            **item.question.model_dump(exclude={"id"}),
            dataset_id=item.dataset_id,
            split=item.split,
            source_id=item.source_id,
            item_hash=item.content_hash,
            dataset_hash=item.content_sha256,
        )


class Example(Item):
    target: str

    def metadata(self) -> dict:
        return self.model_dump(exclude={"target", "question"})
