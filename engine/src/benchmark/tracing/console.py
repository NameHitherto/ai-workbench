import json
import sys


class Console:
    def __init__(self) -> None:
        self.channel = None

    def __call__(self, event: dict) -> None:
        kind = event["type"]
        if kind == "node":
            print(f"\n[{event['node']}]", file=sys.stderr, flush=True)
            return
        if self.channel != kind:
            print(f"\n[{kind}]", flush=True)
            self.channel = kind
        text = (
            json.dumps(event["tool_call"], ensure_ascii=False)
            if kind == "tool_calls"
            else event["text"]
        )
        print(text, end="", flush=True)
