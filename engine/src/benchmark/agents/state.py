from typing import NotRequired, TypedDict

from ..config import Experiment


class AgentState(TypedDict):
    config: Experiment
    templates: NotRequired[dict[str, str]]
    messages: NotRequired[list[dict[str, str]]]
    request: NotRequired[dict]
    ollama: NotRequired[dict]
    thinking: NotRequired[str]
    content: NotRequired[str]
    tool_calls: NotRequired[list[dict]]
    usage: NotRequired[dict]
    error: NotRequired[str | None]
