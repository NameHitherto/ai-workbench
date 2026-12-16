-- 升级前停止旧版消费者并备份评测表。保留全部单题及其不可变轨迹。
LOCK TABLE benchmark_run, benchmark_trial, benchmark_trace_event IN SHARE ROW EXCLUSIVE MODE;

DELETE FROM benchmark_trace_event AS event
USING benchmark_trial AS trial, benchmark_run AS run
WHERE event.trial_id = trial.id AND trial.run_id = run.id
  AND run.mode IN ('SEQUENTIAL', 'RANDOM');

DELETE FROM benchmark_trial AS trial
USING benchmark_run AS run
WHERE trial.run_id = run.id AND run.mode IN ('SEQUENTIAL', 'RANDOM');

DELETE FROM benchmark_run WHERE mode IN ('SEQUENTIAL', 'RANDOM');

ALTER TABLE benchmark_run
  DROP COLUMN selection,
  DROP COLUMN random_seed,
  DROP COLUMN mode,
  DROP CONSTRAINT benchmark_run_status_check,
  ADD CONSTRAINT benchmark_run_status_check
    CHECK (status IN ('CREATED', 'RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED'));
