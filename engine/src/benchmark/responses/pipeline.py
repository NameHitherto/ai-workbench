from typing import Literal, Self

from pydantic import Field, PositiveInt, model_validator

from ..config import Settings
from .events import Channel, ResponseBlock, ResponseEvent
from .filters import ChannelFilter, ControlTokenFilter
from .segmenters.base import BlockSegmenter
from .segmenters.bounded_paragraph import BoundedParagraphSegmenter
from .segmenters.paragraph import ParagraphSegmenter


class ResponseSettings(Settings):
    channels: list[Channel] = Field(
        default_factory=lambda: ["thinking", "content", "tool_calls"], min_length=1
    )
    mode: Literal["incremental", "after_completion"] = "incremental"
    strategy: Literal["paragraph", "bounded_paragraph"] = "paragraph"
    min_chars: PositiveInt | None = Field(default=None, exclude_if=lambda v: v is None)
    max_chars: PositiveInt | None = Field(default=None, exclude_if=lambda v: v is None)
    hide_control_tokens: bool = True

    @model_validator(mode="before")
    @classmethod
    def default_limits(cls, data):
        if (
            isinstance(data, dict)
            and data.get("strategy") == "bounded_paragraph"
            and "min_chars" not in data
            and "max_chars" not in data
        ):
            return {**data, "min_chars": 30, "max_chars": 160}
        return data

    @model_validator(mode="after")
    def validate_limits(self) -> Self:
        if self.strategy == "paragraph":
            if self.model_fields_set.intersection({"min_chars", "max_chars"}):
                raise ValueError("paragraph 不支持 min_chars 和 max_chars")
        elif self.min_chars is None or self.max_chars is None:
            raise ValueError("bounded_paragraph 需要同时指定 min_chars 和 max_chars")
        elif self.max_chars < 2 * self.min_chars - 1:
            raise ValueError("max_chars 必须大于或等于 2 * min_chars - 1")
        return self

    def create_segmenter(self) -> BlockSegmenter:
        if self.strategy == "paragraph":
            return ParagraphSegmenter()
        assert self.min_chars is not None and self.max_chars is not None
        return BoundedParagraphSegmenter(self.min_chars, self.max_chars)


class ResponsePipeline:
    """One instance per round. Only flush the tail after a successful stream."""

    def __init__(self, settings: ResponseSettings):
        self.channels = ChannelFilter(settings.channels)
        self.tokens = ControlTokenFilter() if settings.hide_control_tokens else None
        self.segmenter = settings.create_segmenter()
        self.deferred = settings.mode == "after_completion"
        self.buffer: list[ResponseEvent] = []
        self.channel: Channel | None = None

    def feed(self, event: ResponseEvent) -> list[ResponseBlock]:
        if self.deferred:
            self.buffer.append(event)
            return []
        return self._process(event)

    def _process(self, event: ResponseEvent) -> list[ResponseBlock]:
        blocks = self._flush() if self.channel != event.channel else []
        if not self.channels.accepts(event.channel):
            return blocks
        self.channel = event.channel
        if self.tokens and event.tool_call is None:
            event = ResponseEvent(event.channel, self.tokens.feed(event.text))
        blocks.extend(self.segmenter.feed(event))
        return blocks

    def _flush(self) -> list[ResponseBlock]:
        blocks = []
        if self.channel and self.tokens:
            blocks.extend(self.segmenter.feed(ResponseEvent(self.channel, self.tokens.finish())))
        self.channel = None
        return blocks + self.segmenter.finish()

    def finish(self) -> list[ResponseBlock]:
        blocks = [block for event in self.buffer for block in self._process(event)]
        self.buffer.clear()
        return blocks + self._flush()
