FROM python:3.12-slim
WORKDIR /opt/benchmark
RUN pip install --no-cache-dir uv
COPY pyproject.toml uv.lock setup.py ./
RUN uv sync --locked --no-install-project --no-dev
COPY eeg-requirements.txt ./
RUN uv venv /opt/eeg && uv pip install --python /opt/eeg/bin/python --no-cache -r eeg-requirements.txt
COPY src/ src/
COPY configs/ configs/
COPY prompts/ prompts/
RUN uv sync --locked --no-dev
ENTRYPOINT ["/opt/benchmark/.venv/bin/benchmark", "serve", "--host", "0.0.0.0"]
