import re
import unicodedata
from typing import NamedTuple

from ..events import Channel, ResponseBlock, ResponseEvent
from .paragraph import BLANK_LINE

_NONSPACE = re.compile(r"\S")
_BOUNDARY = re.compile(r"\S\s*")
_ABBREVIATION = re.compile(
    r"\b(?:[a-z]|mr|mrs|ms|dr|prof|vs|etc|e\.g|i\.e|(?:[a-z]\.)+[a-z]|\d+)\.$", re.IGNORECASE
)
_CLOSING = "”’」』】）》)]}\"'*"
_SENTENCE = "。！？!?…"


class _Cut(NamedTuple):
    end: int
    next_start: int
    reason: str


def _heading(text: str, end: int) -> bool:
    return text[end - 1] in ":：" or text[text.rfind("\n", 0, end) + 1] == "#"


def _priority(text: str, end: int, start: int) -> tuple[int, str]:
    """Lower ranks win. Keep punctuation and common multi-codepoint characters together."""
    left, right = text[end - 1], text[start]
    if end == start:
        if (
            "\u200d" in (left, right)
            or unicodedata.category(right).startswith("M")
            or "🏻" <= right <= "🏿"
            or ("🇦" <= left <= "🇿" and "🇦" <= right <= "🇿")
        ):
            return 7, "hard_cut"
        if right in _CLOSING + _SENTENCE + "，；、：,;.!:" or left in "“‘「『【（《([{":
            return 6, "hard_cut"

    pos = end
    while pos and text[pos - 1] in _CLOSING:
        pos -= 1
    last = text[pos - 1] if pos else left
    if last in _SENTENCE or (
        last == "." and start > end and not _ABBREVIATION.search(text, 0, pos)
    ):
        return 0, "sentence"
    if "\n" in text[end:start] and not _heading(text, end):
        return 1, "line"
    if last in "；;，、—" or (last == "," and start > end):
        return 2, "clause"
    if start > end:
        return 3, "space"
    return 4, "hard_cut"


def _long_cut(text: str, minimum: int, maximum: int) -> _Cut:
    """Consider only cuts that leave a full tail, unless whitespace makes that impossible."""
    best = None
    best_rank = 8
    fallback = None
    for match in _BOUNDARY.finditer(text):
        end, start = match.start() + 1, match.end()
        if end > maximum:
            break
        remaining = len(text) - start
        if end < minimum or remaining < minimum:
            if start > end:
                deficit = max(0, minimum - end) + max(0, minimum - remaining)
                if fallback is None or deficit <= fallback[0]:
                    fallback = deficit, _Cut(end, start, "separator_conflict")
            continue
        rank, reason = _priority(text, end, start)
        if rank <= best_rank:
            best_rank = rank
            best = _Cut(end, start, reason)
    if best is not None:
        return best
    # With maximum >= 2 * minimum - 1 only a run of whitespace can prevent a valid cut.
    assert fallback is not None
    return fallback[1]


class BoundedParagraphSegmenter:
    """Commit stable prefixes only. A transport event may contain any number of blocks."""

    def __init__(self, min_chars: int, max_chars: int):
        self.minimum = min_chars
        self.maximum = max_chars
        self.channel: Channel | None = None
        self.pending: list[str] = []
        self.whitespace: list[str] = []
        self.separator = ""
        self.check_at = max_chars + min_chars

    def feed(self, event: ResponseEvent) -> list[ResponseBlock]:
        blocks = self.finish() if self.channel != event.channel else []
        if event.tool_call is not None:
            blocks.append(ResponseBlock(event.channel, event.text, event.tool_call))
            return blocks
        self.channel = event.channel
        for char in event.text:
            if char.isspace():
                if self.pending:
                    self.whitespace.append(char)
                continue
            if self.whitespace:
                gap = "".join(self.whitespace)
                self.whitespace.clear()
                if BLANK_LINE.search(gap):
                    gap = "\n\n"
                    size = len(self.pending)
                    if self.minimum <= size <= self.maximum:
                        self.check_at = min(self.check_at, size + 2 + self.minimum)
                self.pending.extend(gap)
            self.pending.append(char)
            if len(self.pending) >= self.check_at:
                blocks.extend(self._drain(final=False))
        return blocks

    def _next_cut(self, text: str, final: bool) -> _Cut | None:
        # A paragraph can leave the buffer as soon as the next block has enough text.
        end = text.find("\n\n", self.minimum, self.maximum + 2)
        while end >= 0 and _heading(text, end):
            end = text.find("\n\n", end + 2, self.maximum + 2)
        if end >= 0 and len(text) >= end + 2 + self.minimum:
            return _Cut(end, end + 2, "paragraph")

        if not final:
            # The rightmost candidate may be followed by whitespace excluded from both blocks.
            tail = _NONSPACE.search(text, self.maximum)
            self.check_at = (tail.start() if tail else self.maximum) + self.minimum
            if end >= 0:
                self.check_at = min(self.check_at, end + 2 + self.minimum)
            if len(text) < self.check_at:
                return None
        if len(text) > self.maximum:
            return _long_cut(text, self.minimum, self.maximum)
        reason = "end"
        if len(text) < self.minimum:
            reason = "separator_conflict" if self.separator else "short_channel"
        return _Cut(len(text), len(text), reason)

    def _drain(self, *, final: bool) -> list[ResponseBlock]:
        text = "".join(self.pending)
        blocks = []
        while text:
            cut = self._next_cut(text, final)
            if cut is None:
                break
            assert self.channel is not None
            blocks.append(
                ResponseBlock(
                    self.channel,
                    text[: cut.end],
                    separator_before=self.separator,
                    split_reason=cut.reason,
                )
            )
            self.separator = text[cut.end : cut.next_start]
            text = text[cut.next_start :]
        self.pending = list(text)
        return blocks

    def finish(self) -> list[ResponseBlock]:
        blocks = self._drain(final=True)
        self.channel = None
        self.whitespace.clear()
        self.separator = ""
        self.check_at = self.maximum + self.minimum
        return blocks
