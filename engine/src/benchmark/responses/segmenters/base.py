from typing import Protocol

from ..events import ResponseBlock, ResponseEvent


class BlockSegmenter(Protocol):
    def feed(self, event: ResponseEvent) -> list[ResponseBlock]: ...

    def finish(self) -> list[ResponseBlock]: ...
