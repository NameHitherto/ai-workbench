from collections.abc import Callable
from pathlib import Path

from langgraph.graph import END, START, StateGraph

from ...agents.nodes.model import Run, call_model, prepare_request, save_response
from ...config import Experiment
from ...models.ollama.client import Ollama
from ...tracing.recorder import Recorder
from .context import LogiQA2State, build_context
from .items import Question


def build_graph(*, dry_run: bool = False):
    graph = StateGraph(LogiQA2State, context_schema=Run)
    graph.add_node("context", build_context)
    graph.add_node("request", prepare_request)
    graph.add_edge(START, "context")
    graph.add_edge("context", "request")
    if dry_run:
        graph.add_edge("request", END)
    else:
        graph.add_node("model", call_model)
        graph.add_node("aggregate", save_response)
        graph.add_edge("request", "model")
        graph.add_edge("model", "aggregate")
        graph.add_edge("aggregate", END)
    return graph.compile()


async def run_direct(
    question: Question,
    config: Experiment,
    client: Ollama,
    recorder: Recorder,
    *,
    dry_run: bool = False,
    emit: Callable[[dict], None] | None = None,
    templates: dict[str, str] | None = None,
    expected_digest: str | None = None,
) -> tuple[LogiQA2State, Path]:
    """Run a fresh graph. No Inspect dependencies, prior messages or grading data."""
    recorder.snapshot("config.json", config.model_dump())
    state: LogiQA2State = {"sample": question, "config": config}
    if templates is not None:
        state["templates"] = templates
    graph = build_graph(dry_run=dry_run)
    async for part in graph.astream(
        state,
        context=Run(client, recorder, expected_digest=expected_digest),
        stream_mode=["updates", "custom"],
        version="v2",
    ):
        if part["type"] == "custom":
            if emit:
                emit(part["data"])
        else:
            for node, update in part["data"].items():
                state.update(update or {})
                if node == "context":
                    recorder.snapshot("templates.json", state["templates"])
                if emit:
                    emit(
                        {
                            "type": "node",
                            "node": node,
                            "data": update or {},
                            "trace": str(recorder.path),
                        }
                    )
    return state, recorder.path
