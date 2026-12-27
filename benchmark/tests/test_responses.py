import random

import pytest

from benchmark.experiments.config import Playback
from benchmark.experiments.execution import PlaybackClock
from benchmark.responses.events import ResponseEvent, normalize
from benchmark.responses.pipeline import ResponsePipeline, ResponseSettings


@pytest.mark.parametrize("mode", ["incremental", "after_completion"])
def test_paragraphs_independent_of_transport_boundaries(mode):
    text = "<think>第一行\r\n第二行\r\n \t\r\n\nEnglish. <|im_end|>\n\n尾段</think>"
    for seed in range(30):
        rng = random.Random(seed)
        pipeline = ResponsePipeline(ResponseSettings(mode=mode))
        blocks = []
        pos = 0
        while pos < len(text):
            end = pos + rng.randint(1, 6)
            blocks.extend(pipeline.feed(ResponseEvent("thinking", text[pos:end])))
            pos = end
        blocks.extend(pipeline.feed(ResponseEvent("content", "答案：A")))
        if mode == "after_completion":
            assert blocks == []
        else:
            assert len(blocks) == 3
        blocks.extend(pipeline.finish())
        assert [(b.channel, b.text) for b in blocks] == [
            ("thinking", "第一行\r\n第二行"),
            ("thinking", "English."),
            ("thinking", "尾段"),
            ("content", "答案：A"),
        ]
        assert not pipeline.finish()


def test_tools_stay_structured_and_filtered_channels_still_end_a_paragraph():
    tool = {"function": {"name": "test", "arguments": {"a": "x\n\n<think>"}}}
    event = normalize({"type": "tool_calls", "tool_call": tool})
    pipeline = ResponsePipeline(ResponseSettings())
    assert pipeline.feed(event)[0].tool_call == tool
    pipeline = ResponsePipeline(ResponseSettings(channels=["content"], hide_control_tokens=False))
    assert not pipeline.feed(ResponseEvent("thinking", "hidden"))
    assert not pipeline.feed(ResponseEvent("content", "<think>hello"))
    assert [b.text for b in pipeline.feed(event)] == ["<think>hello"]
    assert not pipeline.finish()


def test_no_forced_split_or_loss_of_literal_angle_brackets():
    pipeline = ResponsePipeline(ResponseSettings())
    text = "a < b" * 2000 + "<unknown><th"
    assert not pipeline.feed(ResponseEvent("content", text))
    assert pipeline.finish()[0].text == text


def test_simulated_wait_includes_previous_delays():
    clock = PlaybackClock(Playback())
    for ready_ms in [12000, 16000, 24000]:
        clock.mark(ready_ms)
    timing = clock.summary({"eval_count": 100, "eval_duration": 2_000_000_000})
    assert timing["waitCount"] == 2
    assert timing["waitMs"] == 4000
    assert timing["tokensPerSecond"] == 50
