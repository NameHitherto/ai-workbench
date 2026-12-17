from unittest.mock import MagicMock

import pytest

from benchmark.benchmarks.logiqa2.repository import load_example


def test_load_only_ready_items_in_read_only_transaction(monkeypatch):
    connection = MagicMock()
    connection.__enter__.return_value = connection
    monkeypatch.setattr("psycopg.connect", lambda *args, **kwargs: connection)

    def execute(sql, params):
        assert connection.read_only is True
        assert "d.status = 'READY'" in sql
        assert "raw_payload" not in sql
        assert params == (4,)
        return MagicMock(
            fetchone=lambda: {
                "id": 4,
                "task": "MRC",
                "language": "en",
                "context": None,
                "question": "Choose",
                "options": ["One", "Two"],
                "gold_answer": "A",
                "source_id": "q",
                "content_hash": "hash",
                "content_sha256": "sha",
                "split": "dev",
                "dataset_id": 3,
            }
        )

    connection.execute.side_effect = execute
    sample = load_example("unused", 4)
    assert sample.target == "A"
    assert "gold_answer" not in sample.question.model_dump()
    assert "target" not in sample.metadata()
    connection.execute.side_effect = None
    connection.execute.return_value.fetchone.return_value = None
    with pytest.raises(ValueError, match="未找到就绪"):
        load_example("unused", 4)
