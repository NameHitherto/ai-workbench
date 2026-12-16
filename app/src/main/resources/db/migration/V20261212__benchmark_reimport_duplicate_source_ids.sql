-- Old imports merged distinct questions sharing an upstream id. Invalidate only the affected
-- official English dev digest so that the next explicit import repairs the missing rows.
UPDATE benchmark_dataset SET content_sha256 = NULL
WHERE benchmark_code = 'LOGIQA2' AND task = 'MRC' AND language = 'en' AND split = 'dev'
  AND content_sha256 = 'bbefb563b7ddc02640ccdc314c1315d5727dba48539d0ecdd126fa351e511b09'
  AND item_count < 1569;

-- NLI records with an empty major premise and a non-empty minor premise are now valid.
UPDATE benchmark_dataset SET content_sha256 = NULL
WHERE benchmark_code = 'LOGIQA2' AND task = 'NLI' AND skipped_count > 0;
