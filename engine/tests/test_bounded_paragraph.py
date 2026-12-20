import random

import pytest
from pydantic import ValidationError

from benchmark.config import ROOT
from benchmark.experiments.config import ExperimentSettings
from benchmark.responses.events import ResponseEvent, normalize
from benchmark.responses.pipeline import ResponsePipeline, ResponseSettings
from benchmark.responses.segmenters.paragraph import BLANK_LINE


def bounded(**settings):
    return ResponsePipeline(ResponseSettings(strategy="bounded_paragraph", **settings))


def split(chunks, **settings):
    pipeline = bounded(**settings)
    blocks = [b for chunk in chunks for b in pipeline.feed(ResponseEvent("content", chunk))]
    if settings.get("mode") == "after_completion":
        assert not blocks
    blocks.extend(pipeline.finish())
    assert not pipeline.finish()
    return blocks


def restore(blocks):
    return "".join(b.separator_before + b.text for b in blocks)


def test_example_and_default_limits_preserve_legacy_settings():
    example, _ = ExperimentSettings.load(ROOT / "configs/logiqa2/experiment.toml")
    default = ResponseSettings(strategy="bounded_paragraph")
    assert example.response == default
    assert (default.min_chars, default.max_chars) == (30, 160)
    assert ResponseSettings().strategy == "paragraph"
    assert "min_chars" not in ResponseSettings().model_dump()
    assert "max_chars" not in ResponseSettings(strategy="paragraph").model_dump()


@pytest.mark.parametrize(
    "values",
    [
        {"min_chars": 30},
        {"max_chars": 160},
        {"min_chars": 0, "max_chars": 5},
        {"min_chars": 3, "max_chars": 4},
        {"min_chars": True, "max_chars": 8},
        {"min_chars": 2, "max_chars": "8"},
        {"min_chars": 2, "max_chars": 8, "strategy": "paragraph"},
    ],
)
def test_invalid_limits(values):
    with pytest.raises(ValidationError):
        ResponseSettings.model_validate({"strategy": "bounded_paragraph", **values})


def test_early_paragraph_waits_for_tail_and_preserves_internal_breaks():
    pipeline = bounded()
    first = "甲" * 25 + "\n\n" + "乙" * 15
    text = " \t" + first + " \r\n \t\r\n\n" + "丙" * 29
    assert not pipeline.feed(ResponseEvent("thinking", text))
    assert not pipeline.feed(ResponseEvent("thinking", " \r"))
    blocks = pipeline.feed(ResponseEvent("thinking", "\n丁"))
    assert [(b.text, b.split_reason) for b in blocks] == [(first, "paragraph")]
    tail = pipeline.finish()
    assert tail[0].text == "丙" * 29 + " \r\n丁"
    assert restore(blocks + tail) == first + "\n\n" + tail[0].text


def test_first_long_block_streams_at_limit_plus_reserve():
    pipeline = bounded()
    assert not pipeline.feed(ResponseEvent("content", "字" * 189))
    blocks = pipeline.feed(ResponseEvent("content", "字"))
    assert [(len(b.text), b.split_reason) for b in blocks] == [(160, "hard_cut")]
    assert len(pipeline.finish()[0].text) == 30


@pytest.mark.parametrize(
    ("text", "sizes", "reason"),
    [
        ("甲" * 25 + "\n\n" + "乙" * 15 + "\n\n" + "丙" * 35, [42, 35], "paragraph"),
        ("甲" * 89 + "。" + "乙" * 64 + "。" + "丙" * 14 + "。", [90, 80], "sentence"),
        ("甲" * 161, [131, 30], "hard_cut"),
        ("甲" * 160, [160], "end"),
        ("甲" * 30, [30], "end"),
        ("答案：B", [4], "short_channel"),
        ("甲" * 19 + " " * 185 + "乙" * 20, [19, 20], "separator_conflict"),
        ("甲" * 58 + "。”" + "乙" * 110, [60, 110], "sentence"),
        ("甲" * 44 + "？！" + "乙" * 80 + "，" + "丙" * 40, [46, 121], "sentence"),
        ("甲" * 60 + "\r\n" + "乙" * 110, [60, 110], "line"),
        ("甲" * 59 + "；" + "乙" * 110, [60, 110], "clause"),
        ("a" * 65 + " " + "b" * 110, [65, 110], "space"),
    ],
)
def test_preferred_cuts_and_lossless_reassembly(text, sizes, reason):
    blocks = split([text])
    assert [len(b.text) for b in blocks] == sizes
    assert blocks[0].split_reason == reason
    assert restore(blocks) == text


@pytest.mark.parametrize("heading", ["# Section", "接下来讨论："])
def test_keep_heading_with_following_paragraph(heading):
    text = heading + "\n\n这里是正文内容。"
    assert [b.text for b in split(text, min_chars=4, max_chars=24)] == [text]


def test_english_sentence_avoids_abbreviations_and_decimal_points():
    sentence = 'He said "Yes."'
    text = sentence + " Dr. Smith chose A. 3.14 is a decimal value"
    blocks = split([text], min_chars=5, max_chars=30)
    assert blocks[0].text == sentence
    assert blocks[0].split_reason == "sentence"
    assert restore(blocks) == text


@pytest.mark.parametrize("group", ["e\u0301", "👩‍💻", "👍🏻", "🇨🇳"])
def test_prefer_cut_before_combining_sequence(group):
    text = "甲" * 7 + group + "乙" * 7
    blocks = split(text, min_chars=3, max_chars=8)
    assert blocks[0].text == "甲" * 7
    assert blocks[1].text.startswith(group)
    assert restore(blocks) == text


def test_filtered_channels_end_blocks_and_tools_are_not_limited():
    tool = {"function": {"name": "test", "arguments": {"text": "<think>\n\n" * 60}}}
    event = normalize({"type": "tool_calls", "tool_call": tool})
    pipeline = bounded(channels=["content", "tool_calls"])
    assert not pipeline.feed(ResponseEvent("content", "答案：A"))
    blocks = pipeline.feed(ResponseEvent("thinking", "hidden"))
    assert [b.text for b in blocks] == ["答案：A"]
    assert not pipeline.feed(ResponseEvent("content", "答案：B"))
    blocks = pipeline.feed(event)
    assert blocks[0].text == "答案：B" and blocks[0].separator_before == ""
    assert blocks[1].tool_call == tool and len(blocks[1].text) > 160
    assert blocks[1].split_reason is None
    assert not pipeline.finish()


@pytest.mark.parametrize("mode", ["incremental", "after_completion"])
def test_transport_boundaries_and_modes_do_not_change_results(mode):
    text = (
        "  <think>第一行\r\n第二行\r\n \t\r\n\nEnglish. <|im_end|>\n\n尾段</think>" * 30
    ) + "<th"
    expected = split([text])
    assert restore(expected) == ("第一行\r\n第二行\n\nEnglish.\n\n尾段  " * 30).rstrip() + "<th"
    assert split(text, mode=mode) == expected
    for seed in range(10):
        rng = random.Random(seed)
        chunks = []
        pos = 0
        while pos < len(text):
            end = pos + rng.randint(1, 24)
            chunks.append(text[pos:end])
            pos = end
        assert split(chunks, mode=mode) == expected


def test_random_whitespace_and_custom_limits():
    rng = random.Random(716)
    for _ in range(200):
        minimum = rng.randint(1, 12)
        limits = {"min_chars": minimum, "max_chars": 2 * minimum - 1}
        text = "".join(
            rng.choices(["\n\n", "\r\n", " ", "\t", " " * 50, "甲", "！？", "word", "a" * 30], k=25)
        )
        blocks = split([text], **limits)
        assert split(text, **limits) == blocks
        assert restore(blocks) == "\n\n".join(
            p.strip() for p in BLANK_LINE.split(text) if p.strip()
        )
        for block in blocks:
            assert block.text.strip() == block.text
            assert 0 < len(block.text) <= limits["max_chars"]
            if len(block.text) < minimum:
                assert block.split_reason in ("short_channel", "separator_conflict")
