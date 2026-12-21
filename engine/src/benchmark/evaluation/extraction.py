import json
from dataclasses import dataclass
from pathlib import Path

from ..config import ROOT, Model
from ..models.ollama.capabilities import thinking_values
from ..models.ollama.client import Ollama
from ..tracing.recorder import write_bytes, write_json


@dataclass(frozen=True)
class ChoiceExtractor:
    client: Ollama
    model: Model
    timeout: float
    prompt: str

    @classmethod
    async def create(cls, client: Ollama, name: str, timeout: float, directory: Path):
        model = Model(name=name, num_predict=1024)
        details = await client.describe(model)
        if False in thinking_values(details["show"]):
            model = model.model_copy(update={"think": False})
        write_json(directory / "model.json", details)
        prompt = (ROOT / "prompts/extract_choice.txt").read_text("utf-8").strip()
        return cls(client, model, timeout, prompt)

    async def extract(self, options: list[str], content: str, directory: Path) -> int | None:
        """Return a zero-based choice. Only the options and visible answer enter this chat."""
        choices = {chr(65 + i): value for i, value in enumerate(options)}
        schema = {
            "type": "object",
            "properties": {"answer": {"type": "string", "enum": [*choices, "UNKNOWN"]}},
            "required": ["answer"],
            "additionalProperties": False,
        }
        data = json.dumps({"options": choices, "response": content}, ensure_ascii=False)
        messages = [
            {"role": "system", "content": self.prompt},
            {"role": "user", "content": data},
        ]
        request = self.client.prepare(self.model, messages, schema=schema)
        directory.mkdir(parents=True)
        write_bytes(directory / "request.json", request.content)
        parts = []
        with (directory / "response.ndjson").open("wb", buffering=0) as raw:
            async for chunk in self.client.chat(request, self.timeout, raw):
                if chunk.done_reason not in (None, "stop") or chunk.message.tool_calls:
                    raise ValueError("提取响应不完整或含工具调用")
                parts.append(chunk.message.content)
        # Preserve duplicate keys so two conflicting answers cannot collapse to the last one.
        result = json.loads("".join(parts), object_pairs_hook=tuple)
        if not isinstance(result, tuple) or len(result) != 1 or result[0][0] != "answer":
            raise ValueError("提取结果格式错误")
        answer = result[0][1]
        if answer == "UNKNOWN":
            return None
        if not isinstance(answer, str) or answer not in choices:
            raise ValueError("提取的选项无效")
        return ord(answer) - 65
