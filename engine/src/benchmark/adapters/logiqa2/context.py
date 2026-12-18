from ...agents.state import AgentState
from ...config import ROOT
from .items import Question


class LogiQA2State(AgentState):
    sample: Question


def template_key(question: Question) -> str:
    return f"{question.task}_{question.language}"


def load_templates(prompt: str | None, sample: Question) -> dict[str, str]:
    directory = ROOT / "prompts" / (prompt or "logiqa2")
    language = sample.language
    system = (directory / f"system_{language}.txt").read_text("utf-8").strip()
    template = (directory / f"{sample.task.lower()}_{language}.txt").read_text("utf-8").strip()
    return {"system": system, "user": template}


def build_context(state: LogiQA2State) -> dict:
    sample = state["sample"]
    templates = state.get("templates") or load_templates(state["config"].agent.prompt, sample)
    options = "\n".join(f"{chr(65 + i)}. {value}" for i, value in enumerate(sample.options))
    user = templates["user"].format(
        context=sample.context or "", question=sample.question, options=options
    )
    return {
        "templates": templates,
        "messages": [
            {"role": "system", "content": templates["system"]},
            {"role": "user", "content": user},
        ],
    }
