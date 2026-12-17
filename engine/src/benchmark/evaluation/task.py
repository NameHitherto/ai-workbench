from pathlib import Path

from inspect_ai import Task
from inspect_ai import eval as inspect_eval
from inspect_ai.dataset import Sample
from inspect_ai.log import EvalLog

from ..benchmarks.logiqa2.items import Example
from ..config import Experiment
from .scorer import exact_choice
from .solver import direct_solver


def evaluate(example: Example, config: Experiment, url: str, log_dir: Path) -> EvalLog:
    question = example.question
    sample = Sample(
        id=question.id,
        input=question.question,
        target=example.target,
        metadata={**example.metadata(), "question": question.model_dump()},
    )
    task = Task(
        name="logiqa2_direct",
        dataset=[sample],
        solver=direct_solver(config.model_dump(), url, str(log_dir.resolve())),
        scorer=exact_choice(),
        metadata={"model": config.model.name, "agent": config.agent.name},
    )
    # No Inspect provider, fallback model or automatic sample retries.
    return inspect_eval(
        task,
        model=f"none/{config.model.name}",
        display="none",
        log_dir=str(log_dir),
        log_format="eval",
        retry_on_error=0,
        fail_on_error=True,
        log_samples=True,
    )[0]
