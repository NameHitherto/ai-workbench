from ...config import ROOT
from ..state import AgentState


def build_context(state: AgentState) -> dict:
    sample = state["sample"]
    directory = ROOT / "prompts" / state["config"].agent.prompt
    language = sample.language
    system = (directory / f"system_{language}.txt").read_text("utf-8").strip()
    template = (directory / f"{sample.task.lower()}_{language}.txt").read_text("utf-8").strip()
    options = "\n".join(f"{chr(65 + i)}. {value}" for i, value in enumerate(sample.options))
    user = template.format(context=sample.context or "", question=sample.question, options=options)
    return {
        "templates": {"system": system, "user": template},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
