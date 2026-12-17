from unittest.mock import MagicMock

import pytest

from benchmark.benchmarks.logiqa2.repository import load_example, load_items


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


def test_group_is_ordered_and_never_reads_answers(monkeypatch):
    connection = MagicMock()
    connection.__enter__.return_value = connection
    monkeypatch.setattr("psycopg.connect", lambda *args, **kwargs: connection)

    def execute(sql, params):
        assert connection.read_only is True
        assert "gold_answer" not in sql and "raw_payload" not in sql
        assert "d.benchmark_code = 'LOGIQA2'" in sql
        assert "d.status = 'READY'" in sql and "content_sha256 IS NOT NULL" in sql
        assert params == ([8, 3],)
        return MagicMock(
            fetchall=lambda: [
                {
                    "id": i,
                    "task": "MRC",
                    "language": "en",
                    "context": None,
                    "question": "Choose",
                    "options": ["One", "Two"],
                    "source_id": "q",
                    "content_hash": "hash",
                    "content_sha256": "sha",
                    "split": "dev",
                    "dataset_id": 3,
                }
                for i in [3, 8]
            ]
        )

    connection.execute.side_effect = execute
    assert [i.question.id for i in load_items("unused", [8, 3])] == [8, 3]
    connection.execute.assert_called_once()
    connection.execute.side_effect = None
    connection.execute.return_value.fetchall.return_value = []
    with pytest.raises(ValueError, match="8, 3"):
        load_items("unused", [8, 3])
