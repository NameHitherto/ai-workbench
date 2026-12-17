from typing import Literal

from pydantic import Field

from ..config import Settings
from .events import Channel, ResponseBlock, ResponseEvent
from .filters import ChannelFilter, ControlTokenFilter
from .segmenters.base import BlockSegmenter
from .segmenters.paragraph import ParagraphSegmenter

SEGMENTERS = {"paragraph": ParagraphSegmenter}


class ResponseSettings(Settings):
    channels: list[Channel] = Field(
        default_factory=lambda: ["thinking", "content", "tool_calls"], min_length=1
    )
    mode: Literal["incremental", "after_completion"] = "incremental"
    strategy: Literal["paragraph"] = "paragraph"
    hide_control_tokens: bool = True


class ResponsePipeline:
    """One instance per round. Only flush the tail after a successful stream."""

    def __init__(self, settings: ResponseSettings):
        self.channels = ChannelFilter(settings.channels)
        self.tokens = ControlTokenFilter() if settings.hide_control_tokens else None
        self.segmenter: BlockSegmenter = SEGMENTERS[settings.strategy]()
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
