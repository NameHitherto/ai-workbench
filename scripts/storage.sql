BEGIN;
UPDATE resumes SET storage_url = replace(storage_url, 'http://localhost:9000/ai-workbench/', 'http://localhost:9000/interview-guide/')
 WHERE storage_url LIKE 'http://localhost:9000/ai-workbench/%';
UPDATE knowledge_bases SET storage_url = replace(storage_url, 'http://localhost:9000/ai-workbench/', 'http://localhost:9000/interview-guide/')
 WHERE storage_url LIKE 'http://localhost:9000/ai-workbench/%';
-- The same host proxy is reached through Docker Desktop's gateway from the app container.
UPDATE network_proxy_setting
SET proxy_url = replace(replace(proxy_url, '://127.0.0.1:', '://host.docker.internal:'),
                        '://localhost:', '://host.docker.internal:')
WHERE proxy_url LIKE '%://127.0.0.1:%' OR proxy_url LIKE '%://localhost:%';
COMMIT;
