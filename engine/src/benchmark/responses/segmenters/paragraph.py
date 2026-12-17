import re

from ..events import Channel, ResponseBlock, ResponseEvent

BLANK_LINE = re.compile(r"\r?\n[ \t]*\r?\n")


class ParagraphSegmenter:
    def __init__(self):
        self.channel: Channel | None = None
        self.pending = ""

    def feed(self, event: ResponseEvent) -> list[ResponseBlock]:
        blocks = self.finish() if self.channel != event.channel else []
        if event.tool_call is not None:
            blocks.append(ResponseBlock(event.channel, event.text, event.tool_call))
            return blocks
        self.channel = event.channel
        self.pending += event.text
        if "\n" in event.text:
            *complete, self.pending = BLANK_LINE.split(self.pending)
            blocks.extend(
                ResponseBlock(event.channel, text.strip()) for text in complete if text.strip()
            )
        return blocks

    def finish(self) -> list[ResponseBlock]:
        text, channel = self.pending.strip(), self.channel
        self.pending, self.channel = "", None
        return [ResponseBlock(channel, text)] if channel and text else []
