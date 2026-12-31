import re
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints
from pydantic.alias_generators import to_camel

type RunStatus = Literal["READY", "RUNNING", "COMPLETED", "STOPPED", "INTERRUPTED"]
type TaskStatus = Literal["PENDING", "RUNNING", "SUCCEEDED", "FAILED", "SKIPPED"]


RUN_ID_PATTERN = r"^[0-9]{8}-[0-9]{6}-[0-9a-f]{8}$"


def validate_device_name(value: str) -> str:
    if re.fullmatch(r"CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]", value, re.IGNORECASE):
        raise ValueError("被试 ID 不能使用系统保留名称")
    return value


ParticipantId = Annotated[
    str,
    StringConstraints(
        strict=True, strip_whitespace=True, pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"
    ),
    AfterValidator(validate_device_name),
]


def now() -> datetime:
    return datetime.now(UTC)


class Record(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    def data(self) -> dict:
        return self.model_dump(mode="json", by_alias=True)


class ItemSnapshot(Record):
    item_id: int


class ChoiceSnapshot(ItemSnapshot):
    context: str | None
    question: str
    options: list[str] = Field(min_length=2, max_length=26)


class TaskRecord(Record):
    item_id: int
    status: TaskStatus = "PENDING"
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: str | None = None

    def complete(self, error: str | None):
        self.status = "FAILED" if error else "SUCCEEDED"
        self.finished_at = now()
        self.error = error


class EegExperimentLog(Record, extra="forbid"):
    install_dir: str | None = Field(default=None, max_length=512)
    recording_enabled: bool = False
    recording_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    recording_status: str | None = Field(default=None, max_length=32)
    file_verified: bool | None = None
    file_path: str | None = Field(default=None, max_length=1024)
    directory: str | None = Field(default=None, max_length=1024)
    recording_error: str | None = Field(default=None, max_length=512)
    calibration_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    analysis_enabled: bool = False
    analysis_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    analysis_models: list[Literal["classic", "labram", "cbramod"]] = Field(default_factory=list)


class Manifest(Record):
    benchmark: str
    run_id: str
    participant_id: ParticipantId
    participant_started_at: datetime | None = None
    status: RunStatus = "READY"
    started_at: datetime = Field(default_factory=now)
    finished_at: datetime | None = None
    elapsed_ms: float | None = None
    summary: dict[str, int] | None = None
    eeg: EegExperimentLog | None = None

    def close(self, tasks: list[TaskRecord], *, interrupted: bool, cancelled: bool):
        self.finished_at = now()
        self.elapsed_ms = round((self.finished_at - self.started_at).total_seconds() * 1000, 2)
        self.summary = {
            status.lower(): sum(t.status == status for t in tasks)
            for status in ("PENDING", "RUNNING", "SUCCEEDED", "FAILED", "SKIPPED")
        }
        self.summary["total"] = len(tasks)
        if interrupted:
            self.status = "INTERRUPTED"
        elif cancelled or self.summary["skipped"]:
            self.status = "STOPPED"
        else:
            self.status = "COMPLETED"


class ExperimentError(Exception):
    def __init__(self, code: int, message: str, **data):
        super().__init__(message)
        self.code = code
        self.data = data or None
