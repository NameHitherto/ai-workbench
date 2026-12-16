import re

from inspect_ai.scorer import Score, Scorer, Target, accuracy, scorer
from inspect_ai.solver import TaskState

# Match a standalone answer or an explicitly labelled final choice, never free prose.
CHOICE = re.compile(
    r"(?:(?:final\s+answer|answer|答案)\s*(?:[:：]|is|是)\s*)?"
    r"(?:([a-z])|\(([a-z])\)|\\boxed\{([a-z])\})[.。]?",
    re.IGNORECASE | re.ASCII,
)


def extract(text: str, options: list[str], task: str) -> str | None:
    answers = set()
    for line in text.strip().splitlines():
        line = line.strip().replace("**", "")
        match = CHOICE.fullmatch(line)
        if match:
            index = ord(next(value for value in match.groups() if value).upper()) - 65
            if index >= len(options):
                return None
            answers.add(options[index] if task == "NLI" else chr(65 + index))
        elif task == "NLI" and line.lower() in options:
            answers.add(line.lower())
        elif re.match(r"^(?:final\s+answer|answer|答案)\s*(?:[:：]|is|是)", line, re.IGNORECASE):
            return None
    return answers.pop() if len(answers) == 1 else None


@scorer(metrics=[accuracy()])
def exact_choice() -> Scorer:
    async def score(state: TaskState, target: Target) -> Score:
        question = state.metadata["question"]
        answer = extract(state.output.completion, question["options"], question["task"])
        return Score(
            value=int(answer == target.text),
            answer=answer,
            explanation=f"预测 {answer or 'UNPARSEABLE'}，标准答案 {target.text}",
            metadata={"parse_status": "PARSED" if answer else "UNPARSEABLE"},
        )

    return score
