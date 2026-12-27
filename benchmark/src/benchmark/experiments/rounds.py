import base64
import json
from collections import defaultdict
from pathlib import Path

from pydantic.alias_generators import to_camel

from ..tracing.recorder import Recorder
from .state import TaskRecord


def camel_keys(data: dict) -> dict:
    return {to_camel(k): v for k, v in data.items()}


def response_data(data: dict) -> dict:
    return {
        "thinking": data.get("thinking", ""),
        "content": data.get("content", ""),
        "toolCalls": data.get("tool_calls", []),
    }


def append_record(path: Path, record: dict):
    with path.open("ab") as file:
        file.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode() + b"\n")


def records(path: Path, *, require_complete: bool = False):
    if path.exists():
        with path.open("rb") as file:
            for line in file:
                # A crash may leave an incomplete final record.
                if not line.endswith(b"\n"):
                    if require_complete:
                        raise ValueError("轮次记录不完整")
                    break
                row = json.loads(line)
                if not isinstance(row, dict):
                    raise TypeError("轮次记录格式错误")
                yield row


class RoundRecorder(Recorder):
    """One model call in an existing item directory. The experiment owns its snapshots."""

    def __init__(self, directory: Path, number: int):
        self.path = directory
        self.number = number
        self.raw_path = directory / "response.raw"
        self.requested = False
        self.stream_started = False
        self.digest = None
        self.result = {}

    def snapshot(self, name: str, data: dict):
        # The frozen config and all prompt templates were saved at prepare time.
        pass

    def model(self, details: dict):
        self.digest = details["digest"]

    def request(self, content: bytes):
        # Embed HTTPX's compact JSON verbatim. Publish the offset before streaming any bytes.
        start = self.raw_path.stat().st_size if self.raw_path.exists() else 0
        header = f'{{"round":{self.number},"rawStart":{start},"request":'.encode()
        with (self.path / "requests.jsonl").open("ab") as file:
            file.write(header + content + b"}\n")
        self.requested = True

    def open_raw(self):
        raw = self.raw_path.open("ab", buffering=0)
        self.stream_started = True
        return raw

    def response(self, result: dict):
        # Execution adds playback timing and any cancellation error before committing the row.
        self.result = result

    def finish(self, timing: dict, error: str | None):
        if self.requested:
            end = self.raw_path.stat().st_size if self.raw_path.exists() else 0
            append_record(
                self.path / "responses.jsonl",
                {
                    "round": self.number,
                    "rawEnd": end,
                    "streamStarted": self.stream_started,
                    "digest": self.digest,
                    **self.result,
                    "timing": timing,
                    "error": error,
                },
            )


def raw_response(raw: bytes) -> dict:
    try:
        return {"encoding": "utf-8", "data": raw.decode("utf-8")}
    except UnicodeDecodeError:
        return {"encoding": "base64", "data": base64.b64encode(raw).decode("ascii")}


def round_traces(folder: Path, task: TaskRecord) -> list[dict]:
    requests = list(records(folder / "requests.jsonl"))
    responses = {row["round"]: row for row in records(folder / "responses.jsonl")}
    blocks = defaultdict(list)
    for block in records(folder / "blocks.jsonl"):
        blocks[block["round"]].append(block)
    path = folder / "response.raw"
    has_stream = path.is_file()
    raw = path.read_bytes() if has_stream else b""
    traces = []
    for index, request in enumerate(requests):
        number = request["round"]
        response = responses.get(number, {})
        if not response.get("streamStarted", has_stream):
            continue
        last = index == len(requests) - 1
        limit = len(raw) if last else requests[index + 1]["rawStart"]
        end = response.get("rawEnd", limit)
        start = request["rawStart"]
        if not 0 <= start <= end <= limit <= len(raw):
            raise ValueError("原始响应字节范围异常")
        traces.append(
            {
                "round": number,
                "request": request["request"],
                "rawResponse": raw_response(raw[start:end]),
                "response": response_data(response),
                "blocks": blocks[number],
                "usage": camel_keys(response.get("usage", {})),
                "timing": response.get("timing"),
                "error": response.get("error") or (task.error if last else None),
            }
        )
    return traces
