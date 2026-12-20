from typing import Literal

from pydantic import BaseModel

from ..experiments.state import ItemSnapshot, Manifest, Record, TaskRecord


class Result[T](BaseModel):
    code: int = 200
    message: str = "success"
    data: T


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
