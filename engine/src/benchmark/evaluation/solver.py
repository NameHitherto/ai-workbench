from pathlib import Path

from inspect_ai.log import transcript
from inspect_ai.model import ChatMessageAssistant, ChatMessageSystem, ChatMessageUser, ModelOutput
from inspect_ai.solver import Generate, Solver, TaskState, solver

from ..benchmarks.logiqa2.direct import run_direct
from ..benchmarks.logiqa2.items import Question
from ..config import Experiment
from ..models.ollama.client import Ollama
from ..tracing.console import Console
from ..tracing.recorder import Recorder


@solver
def direct_solver(config: dict, url: str, log_dir: str) -> Solver:
    experiment = Experiment.model_validate(config)

    async def solve(state: TaskState, generate: Generate) -> TaskState:
        question = Question.model_validate(state.metadata["question"])
        console = Console()

        def emit(event: dict) -> None:
            console(event)
            if event["type"] == "node":
                transcript().info(event, source="langgraph")

        result, folder = await run_direct(
            question,
            experiment,
            Ollama(url),
            Recorder.new_run(Path(log_dir)),
            emit=emit,
        )
        state.metadata["trace"] = str(folder)
        state.metadata["usage"] = result["usage"]
        state.metadata["ollama"] = result["ollama"]
        state.messages = [
            ChatMessageSystem(content=result["messages"][0]["content"]),
            ChatMessageUser(content=result["messages"][1]["content"]),
            ChatMessageAssistant(content=result["content"]),
        ]
        if result["error"]:
            raise ValueError(result["error"])
        state.output = ModelOutput.from_content(
            model=experiment.model.name,
            content=result["content"],
            stop_reason="max_tokens" if result["usage"].get("done_reason") == "length" else "stop",
        )
        return state

    return solve
