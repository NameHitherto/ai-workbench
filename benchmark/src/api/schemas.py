from typing import Literal

from pydantic import BaseModel, Field, field_validator

from ..experiments.state import (
    EegExperimentLog,
    ItemSnapshot,
    Manifest,
    ParticipantId,
    Record,
    TaskRecord,
)


class Result[T](BaseModel):
    code: int = 200
    message: str = "success"
    data: T


class ParticipantRequest(BaseModel, extra="forbid"):
    participant_id: ParticipantId = Field(alias="participantId")


class StartedExperiment(Record):
    run_id: str
    participant_id: str


class FinishRequest(Record, extra="forbid"):
    eeg: EegExperimentLog | None = None


class ParticipantRating(Record, strict=True, extra="forbid"):
    item_id: int = Field(gt=0)
    participant_correct: bool = Field(description="被试认为模型答对时为 true，答错时为 false")


class ReviewRequest(Record, extra="forbid"):
    items: list[ParticipantRating] = Field(min_length=1)

    @field_validator("items")
    @classmethod
    def unique_items(cls, items: list[ParticipantRating]) -> list[ParticipantRating]:
        if len({item.item_id for item in items}) != len(items):
            raise ValueError("题目 ID 不能重复")
        return items


class PlaybackInfo(Record):
    question_seconds: float
    block_seconds: float
    interval_seconds: float = 5
    tokens_per_second: float = 20
    post_stream_wait_seconds: float = 2


class PreparedItem(ItemSnapshot):
    status: Literal["PENDING"]


class PreparedModel(Record):
    name: str
    digest: str
    preload_ms: float


class PreparedExperiment[T: PreparedItem](Record):
    run_id: str
    participant_id: str
    benchmark: str
    status: Literal["READY"]
    health: dict[str, str]
    model: PreparedModel
    playback: PlaybackInfo
    items: list[T]


class RawResponse(BaseModel):
    encoding: Literal["utf-8", "base64"]
    data: str


class RoundTrace(Record):
    round: int
    request: dict | None
    raw_response: RawResponse
    response: dict
    blocks: list[dict]
    usage: dict
    timing: dict | None
    error: str | None


class ItemTrace(TaskRecord):
    rounds: list[RoundTrace]


class ExperimentTrace[T: ItemTrace](Manifest):
    config: dict
    model: dict
    playback: PlaybackInfo
    templates: dict
    items: list[T]
