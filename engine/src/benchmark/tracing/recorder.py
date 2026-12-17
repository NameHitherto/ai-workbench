import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4


def write_bytes(path: Path, data: bytes):
    temp = path.with_suffix(".tmp")
    temp.write_bytes(data)
    temp.replace(path)


def write_json(path: Path, value: dict | list):
    path.parent.mkdir(parents=True, exist_ok=True)
    write_bytes(path, json.dumps(value, ensure_ascii=False, indent=2).encode("utf-8"))


class Recorder:
    def __init__(self, directory: Path):
        self.path = directory
        self.path.mkdir(parents=True)

    @classmethod
    def new_run(cls, root: Path) -> "Recorder":
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        return cls(root / "raw" / f"{stamp}-{uuid4().hex[:12]}")

    def write(self, name: str, data: dict) -> None:
        write_json(self.path / name, data)
