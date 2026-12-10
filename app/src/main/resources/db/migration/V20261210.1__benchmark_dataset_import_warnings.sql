-- 基准数据集导入容错审计字段：记录跳过的源数据异常行数及抽样明细

ALTER TABLE benchmark_dataset
  ADD COLUMN IF NOT EXISTS skipped_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS import_warnings JSONB NOT NULL DEFAULT '[]'::jsonb;
