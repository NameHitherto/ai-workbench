BEGIN;
SELECT 'CREATE ROLE benchmark_reader LOGIN' WHERE NOT EXISTS
  (SELECT FROM pg_roles WHERE rolname = 'benchmark_reader') \gexec
ALTER ROLE benchmark_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  NOBYPASSRLS PASSWORD :'reader_password';
ALTER ROLE benchmark_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE interview_guide TO benchmark_reader;
GRANT USAGE ON SCHEMA public TO benchmark_reader;
SELECT to_regclass('public.benchmark_item') IS NOT NULL AND
       to_regclass('public.benchmark_dataset') IS NOT NULL AS ready \gset
\if :ready
GRANT SELECT (id, task, language, split, content_sha256, benchmark_code, status)
  ON public.benchmark_dataset TO benchmark_reader;
GRANT SELECT (id, dataset_id, source_id, content_hash, context, question, options, gold_answer)
  ON public.benchmark_item TO benchmark_reader;
\else
\echo Dataset tables are not ready. Start interview-guide to finish setup.
\endif
COMMIT;
