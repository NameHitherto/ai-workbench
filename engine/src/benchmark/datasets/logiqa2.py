from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Question(BaseModel):
    """Only these fields may cross the boundary into the graph."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    id: int
    task: Literal["MRC", "NLI"]
    language: Literal["zh", "en"]
    context: str | None
    question: str
    options: list[str] = Field(min_length=2, max_length=26)


class Example(BaseModel):
    question: Question
    target: str
    dataset_id: int
    split: str
    source_id: str
    content_hash: str
    content_sha256: str

    def metadata(self) -> dict:
        return self.model_dump(exclude={"target", "question"})
