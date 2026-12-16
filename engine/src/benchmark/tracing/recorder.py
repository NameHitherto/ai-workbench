import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4


class Recorder:
    def __init__(self, root: Path):
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        self.path = root / "raw" / f"{stamp}-{uuid4().hex[:12]}"
        self.path.mkdir(parents=True)

    def write(self, name: str, data: dict) -> None:
        (self.path / name).write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )
