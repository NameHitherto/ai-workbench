from .events import Channel

CONTROL_TOKENS = (
    "<think>",
    "</think>",
    "<|im_start|>",
    "<|im_end|>",
    "<|endoftext|>",
    "<|begin_of_text|>",
    "<|end_of_text|>",
    "<|eot_id|>",
    "<tool_call>",
    "</tool_call>",
)


class ChannelFilter:
    def __init__(self, channels: list[Channel]):
        self.channels = frozenset(channels)

    def accepts(self, channel: Channel) -> bool:
        return channel in self.channels


class ControlTokenFilter:
    """Hold only a suffix that could still turn into a control marker."""

    def __init__(self):
        self.pending = ""

    def feed(self, text: str) -> str:
        text = self.pending + text
        self.pending = ""
        if "<" not in text:
            return text
        for marker in CONTROL_TOKENS:
            text = text.replace(marker, "")
        start = text.rfind("<")
        if start >= 0 and any(marker.startswith(text[start:]) for marker in CONTROL_TOKENS):
            self.pending = text[start:]
            text = text[:start]
        return text

    def finish(self) -> str:
        tail, self.pending = self.pending, ""
        return tail
