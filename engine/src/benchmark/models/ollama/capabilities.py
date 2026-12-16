from urllib.parse import urlsplit


def local_url(url: str) -> str:
    parsed = urlsplit(url)
    if (
        parsed.scheme != "http"
        or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}
        or parsed.username is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("请配置本机 Ollama HTTP 根地址，例如 http://127.0.0.1:11434")
    return url.rstrip("/")


def is_local(model: dict) -> bool:
    return not (
        model.get("remote_model")
        or model.get("remote_host")
        or model.get("name", "").endswith((":cloud", "-cloud"))
    )


def thinking_values(details: dict) -> list[bool | str]:
    values = (details.get("thinking") or {}).get("values", [])
    return [item for item in values if isinstance(item, (bool, str))]
