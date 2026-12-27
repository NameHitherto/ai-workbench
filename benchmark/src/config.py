import os
import tomllib
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

_SOURCE_ROOT = Path(__file__).resolve().parents[1]
ROOT = Path(
    os.environ.get(
        "BENCHMARK_HOME", _SOURCE_ROOT if (_SOURCE_ROOT / "configs").is_dir() else Path.cwd()
    )
).resolve()


class Settings(BaseModel):
    model_config = ConfigDict(
        extra="forbid", strict=True, frozen=True, allow_inf_nan=False, validate_default=True
    )


class Agent(Settings):
    name: Literal["direct"] = "direct"
    prompt: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]+$")


class Model(Settings):
    name: str = Field(min_length=1)
    temperature: float = Field(default=0, ge=0)
    top_p: float | None = Field(default=None, ge=0, le=1, exclude_if=lambda v: v is None)
    top_k: int | None = Field(default=None, ge=0, exclude_if=lambda v: v is None)
    min_p: float | None = Field(default=None, ge=0, le=1, exclude_if=lambda v: v is None)
    seed: int = 42
    num_predict: int = Field(default=4096, gt=0)
    think: bool | str | None = None


class Runtime(Settings):
    timeout_seconds: float = Field(default=300, gt=0)
    stream: Literal[True] = True
    max_retries: Literal[0] = 0


class Trace(Settings):
    save_request: Literal[True] = True
    save_raw_stream: Literal[True] = True


class Experiment(Settings):
    agent: Agent = Agent()
    model: Model
    runtime: Runtime = Runtime()
    trace: Trace = Trace()

    @classmethod
    def load(cls, path: Path) -> "Experiment":
        with path.open("rb") as file:
            return cls.model_validate(tomllib.load(file))
