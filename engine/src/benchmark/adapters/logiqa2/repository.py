import psycopg
from psycopg.rows import dict_row

from .items import Example, Item, LogiQA2Snapshot, Question


def load_targets(dsn: str, snapshots: list[LogiQA2Snapshot]) -> dict[int, str]:
    """Read answer keys only during review, checking against the original dataset and item."""
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=5) as conn:
        conn.read_only = True
        rows = conn.execute(
            """
            SELECT i.id, i.dataset_id, i.content_hash, d.content_sha256, i.gold_answer
            FROM public.benchmark_item i
            JOIN public.benchmark_dataset d ON d.id = i.dataset_id
            WHERE i.id = ANY(%s) AND d.benchmark_code = 'LOGIQA2'
              AND d.status = 'READY' AND d.content_sha256 IS NOT NULL
            """,
            ([item.item_id for item in snapshots],),
        ).fetchall()
    by_id = {row["id"]: row for row in rows}
    targets = {}
    for item in snapshots:
        row = by_id.get(item.item_id)
        if (
            not row
            or row["dataset_id"] != item.dataset_id
            or row["content_hash"] != item.item_hash
            or row["content_sha256"] != item.dataset_hash
        ):
            raise ValueError(f"题目 {item.item_id} 不可用或题库版本与实验快照不符")
        targets[item.item_id] = row["gold_answer"]
    return targets


def load_items(dsn: str, item_ids: list[int]) -> list[Item]:
    """Read the whole API group in one snapshot without accessing answer columns."""
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=5) as conn:
        conn.read_only = True
        rows = conn.execute(
            """
            SELECT i.id, d.task, d.language, i.context, i.question, i.options,
                   i.dataset_id, d.split, i.source_id, i.content_hash, d.content_sha256
            FROM public.benchmark_item i
            JOIN public.benchmark_dataset d ON d.id = i.dataset_id
            WHERE i.id = ANY(%s) AND d.benchmark_code = 'LOGIQA2'
              AND d.status = 'READY' AND d.content_sha256 IS NOT NULL
            """,
            (item_ids,),
        ).fetchall()
    items = {}
    for row in rows:
        question = Question(**{key: row.pop(key) for key in Question.model_fields})
        if not question.question.strip() or not all(v.strip() for v in question.options):
            raise ValueError(f"题目 {question.id} 缺少题干或选项")
        items[question.id] = Item(question=question, **row)
    missing = [i for i in item_ids if i not in items]
    if missing:
        raise ValueError(f"题目不存在或数据集尚未就绪，ID {missing}")
    return [items[i] for i in item_ids]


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
