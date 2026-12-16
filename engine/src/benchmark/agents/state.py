from typing import NotRequired, TypedDict

from ..config import Experiment
from ..datasets.logiqa2 import Question


class AgentState(TypedDict):
    sample: Question
    config: Experiment
    templates: NotRequired[dict[str, str]]
    messages: NotRequired[list[dict[str, str]]]
    request: NotRequired[dict]
    ollama: NotRequired[dict]
    thinking: NotRequired[str]
    content: NotRequired[str]
    usage: NotRequired[dict]
    error: NotRequired[str | None]
