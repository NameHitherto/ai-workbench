import os
import tomllib
from pathlib import Path

from pydantic import Field, PositiveInt, field_validator

from ..config import Experiment, Settings
from ..responses.pipeline import ResponseSettings


class Group(Settings):
    name: str = Field(min_length=1)
    inference_config: str = Field(min_length=1)
    item_ids: list[PositiveInt] = Field(min_length=1)

    @field_validator("item_ids")
    @classmethod
    def unique_ids(cls, ids: list[int]) -> list[int]:
        if len(ids) != len(set(ids)):
            raise ValueError("题目 ID 不能重复")
        return ids


class Playback(Settings):
    question_seconds: float = Field(default=10, gt=0)
    block_seconds: float = Field(default=5, gt=0)
    interval_seconds: float = Field(default=5, gt=0)
    tokens_per_second: float = Field(default=20, gt=0)
    post_stream_wait_seconds: float = Field(default=2, gt=0)


class ReviewSettings(Settings):
    model: str | None = Field(default=None, min_length=1)


class ExperimentSettings(Settings):
    experiment: Group
    review: ReviewSettings = ReviewSettings()
    response: ResponseSettings = ResponseSettings()
    playback: Playback = Playback()

    @classmethod
    def load(cls, path: Path) -> tuple["ExperimentSettings", Experiment]:
        with path.open("rb") as file:
            settings = cls.model_validate(tomllib.load(file))
        if os.getenv("BENCHMARK_TEST_PLAYBACK") == "1":
            playback = settings.playback
            shortened = playback.model_copy(
                update={
                    "question_seconds": min(playback.question_seconds, 2.0),
                    "block_seconds": min(playback.block_seconds, 1.0),
                    "interval_seconds": min(playback.interval_seconds, 1.0),
                }
            )
            settings = settings.model_copy(update={"playback": shortened})
        return settings, Experiment.load(path.parent / settings.experiment.inference_config)
