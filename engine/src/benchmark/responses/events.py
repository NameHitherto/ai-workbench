import json
from dataclasses import dataclass
from typing import Literal

Channel = Literal["thinking", "content", "tool_calls"]


@dataclass(frozen=True)
class ResponseEvent:
    channel: Channel
    text: str
    tool_call: dict | None = None


@dataclass(frozen=True)
class ResponseBlock:
    channel: Channel
    text: str
    tool_call: dict | None = None
    separator_before: str | None = None
    split_reason: str | None = None


def normalize(event: dict) -> ResponseEvent:
    """Convert model events, never LangGraph node state, to display input."""
    if event["type"] == "tool_calls":
        call = event["tool_call"]
        return ResponseEvent("tool_calls", json.dumps(call, ensure_ascii=False), call)
    return ResponseEvent(event["type"], event["text"])
