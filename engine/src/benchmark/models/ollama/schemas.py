from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Function(BaseModel, extra="allow"):
    name: str = Field(min_length=1)
    arguments: dict


class ToolCall(BaseModel, extra="allow"):
    function: Function


class Message(BaseModel):
    role: Literal["assistant"]
    content: str = ""
    thinking: str = ""
    tool_calls: list[ToolCall] = Field(default_factory=list)


class Chunk(BaseModel):
    model_config = ConfigDict(strict=True)
    message: Message
    done: bool
    done_reason: str | None = None
    prompt_eval_count: int | None = Field(default=None, ge=0)
    eval_count: int | None = Field(default=None, ge=0)
    total_duration: int | None = None
    load_duration: int | None = None
    prompt_eval_duration: int | None = None
    eval_duration: int | None = None
