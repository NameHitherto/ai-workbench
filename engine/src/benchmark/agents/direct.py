from collections.abc import Callable
from pathlib import Path

from langgraph.graph import END, START, StateGraph

from ..config import Experiment
from ..datasets.logiqa2 import Question
from ..models.ollama.client import Ollama
from ..tracing.recorder import Recorder
from .nodes.context import build_context
from .nodes.model import Run, call_model, prepare_request, save_response
from .state import AgentState


def build_graph(*, dry_run: bool = False):
    graph = StateGraph(AgentState, context_schema=Run)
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
    log_dir: Path,
    *,
    dry_run: bool = False,
    emit: Callable[[dict], None] | None = None,
) -> tuple[AgentState, Path]:
    """Run a fresh graph. No Inspect dependencies, prior messages or grading data."""
    recorder = Recorder(log_dir)
    recorder.write("config.json", config.model_dump())
    state: AgentState = {"sample": question, "config": config}
    graph = build_graph(dry_run=dry_run)
    async for part in graph.astream(
        state,
        context=Run(client, recorder),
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
                    recorder.write("templates.json", state["templates"])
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
