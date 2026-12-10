-- 网络代理设置表（单行全局配置，按显式作用域开关控制生效范围）

CREATE TABLE network_proxy_setting (
  id BIGINT PRIMARY KEY,
  mode VARCHAR(16) NOT NULL DEFAULT 'DIRECT',
  proxy_url VARCHAR(512),
  benchmark_download_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP(6) NOT NULL,
  updated_at TIMESTAMP(6) NOT NULL,
  CONSTRAINT network_proxy_setting_mode_check
    CHECK (mode IN ('DIRECT', 'MANUAL'))
);

COMMENT ON TABLE network_proxy_setting IS '系统网络代理配置（单行记录 id=1，按作用域显式控制生效范围）';
