import psycopg
from psycopg.rows import dict_row

from .logiqa2 import Example, Question


def load_example(dsn: str, item_id: int) -> Example:
    # Read the item and its dataset version in a single snapshot. Never load raw_payload.
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=5) as conn:
        conn.read_only = True
        row = conn.execute(
            """
            SELECT i.id, d.task, d.language, i.context, i.question, i.options,
                   i.gold_answer, i.dataset_id, d.split, i.source_id,
                   i.content_hash, d.content_sha256
            FROM public.benchmark_item i
            JOIN public.benchmark_dataset d ON d.id = i.dataset_id
            WHERE i.id = %s AND d.benchmark_code = 'LOGIQA2'
              AND d.status = 'READY' AND d.content_sha256 IS NOT NULL
            """,
            (item_id,),
        ).fetchone()
    if not row:
        raise ValueError(f"未找到就绪的 LogiQA2 题目 {item_id}，请检查题目 ID 和数据集导入状态")
    question = Question(**{key: row.pop(key) for key in Question.model_fields})
    return Example(question=question, target=row.pop("gold_answer"), **row)
