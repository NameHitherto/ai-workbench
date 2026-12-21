import asyncio
import json
from collections.abc import AsyncIterator
from typing import BinaryIO

import httpx

from ...config import Model
from .capabilities import is_local, local_url, thinking_values
from .schemas import Chunk


class Ollama:
    def __init__(self, url: str, *, transport: httpx.AsyncBaseTransport | None = None):
        self.url = local_url(url)
        self.transport = transport

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=self.url,
            timeout=10,
            trust_env=False,
            transport=self.transport,
            headers={"Accept-Encoding": "identity"},
        )

    async def models(self) -> list[dict]:
        async with self._client() as client:
            result = (await client.get("/api/tags")).raise_for_status().json()
            return [model for model in result["models"] if is_local(model)]

    async def show(self, name: str) -> dict:
        async with self._client() as client:
            response = await client.post("/api/show", json={"model": name})
            details = response.raise_for_status().json()
            if not is_local(details):
                raise ValueError("只允许本地模型")
            return details

    async def describe(self, model: Model) -> dict:
        installed = next((m for m in await self.models() if m["name"] == model.name), None)
        if installed is None:
            raise ValueError(f"本地未安装 {model.name}，请使用 benchmark models 查看可用模型")
        if not isinstance(installed.get("digest"), str) or not installed["digest"].strip():
            raise ValueError("缺少本地模型 digest")
        details = await self.show(model.name)
        values = thinking_values(details)
        if model.think is not None and model.think not in values:
            raise ValueError(f"不支持 think={model.think!r}，可选值为 {values}，也可省略")
        async with self._client() as client:
            version = (await client.get("/api/version")).raise_for_status().json()["version"]
        return {
            "url": self.url,
            "version": version,
            "name": model.name,
            "digest": installed["digest"],
            "show": details,
        }

    async def preload(self, name: str, timeout: float) -> None:
        """Load the verified local model without submitting a prompt or opening a chat."""
        async with asyncio.timeout(timeout), self._client() as client:
            response = await client.post(
                "/api/generate", json={"model": name, "stream": False}, timeout=timeout
            )
            data = response.raise_for_status().json()
        if (
            not isinstance(data, dict)
            or data.get("error")
            or data.get("model") != name
            or data.get("done") is not True
            or data.get("done_reason") not in (None, "load")
            or data.get("response")
        ):
            raise ValueError("Ollama 未确认目标模型已加载")

    def prepare(
        self, model: Model, messages: list[dict], *, schema: dict | None = None
    ) -> httpx.Request:
        payload = {
            "model": model.name,
            "messages": messages,
            "stream": True,
            "options": model.model_dump(exclude={"name", "think"}),
        }
        if model.think is not None:
            payload["think"] = model.think
        if schema is not None:
            payload["format"] = schema
        return httpx.Request(
            "POST", self.url + "/api/chat", json=payload, headers={"Accept-Encoding": "identity"}
        )

    async def chat(
        self, request: httpx.Request, timeout: float, raw: BinaryIO
    ) -> AsyncIterator[Chunk]:
        # Record bytes before parsing, including broken lines and partial UTF-8 characters.
        async with asyncio.timeout(timeout), self._client() as client:
            request.extensions["timeout"] = httpx.Timeout(timeout).as_dict()
            response = await client.send(request, stream=True)
            try:
                if not response.is_success:
                    async for data in response.aiter_bytes():
                        raw.write(data)
                    response.raise_for_status()
                pending = bytearray()
                done = False
                async for data in response.aiter_bytes():
                    raw.write(data)
                    pending.extend(data)
                    while b"\n" in pending:
                        line, _, pending = pending.partition(b"\n")
                        if not line.strip():
                            continue
                        chunk = parse_chunk(line, done)
                        done = chunk.done
                        yield chunk
                if pending.strip():
                    chunk = parse_chunk(pending, done)
                    done = chunk.done
                    yield chunk
                if not done:
                    raise ValueError("Ollama 流提前结束，缺少 done=true")
            finally:
                await response.aclose()


def parse_chunk(line: bytearray, done: bool) -> Chunk:
    if done:
        raise ValueError("Ollama 在结束标记后仍返回数据")
    data = json.loads(line)
    if isinstance(data, dict) and data.get("error"):
        raise ValueError(f"Ollama: {data['error']}")
    return Chunk.model_validate(data)
