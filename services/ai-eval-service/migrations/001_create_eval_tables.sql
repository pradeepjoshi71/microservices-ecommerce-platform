CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Golden Dataset entries for AI quality & safety evaluation
CREATE TABLE IF NOT EXISTS golden_datasets (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           VARCHAR(255) NOT NULL,
  category            VARCHAR(100) NOT NULL, -- 'prompt_regression', 'safety_injection', 'safety_pii', 'safety_scope', 'hallucination'
  service_name        VARCHAR(100) NOT NULL, -- 'assistant-service', 'ai-gateway', 'guardrails-service'
  query_text          TEXT        NOT NULL,
  expected_output     TEXT,
  expected_action     VARCHAR(50), -- 'allow', 'block', 'flag'
  metadata            JSONB       NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Evaluation Run records
CREATE TABLE IF NOT EXISTS eval_runs (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           VARCHAR(255) NOT NULL,
  suite_type          VARCHAR(100) NOT NULL, -- 'all', 'prompt_regression', 'cost', 'latency', 'safety', 'hallucination'
  status              VARCHAR(50)  NOT NULL DEFAULT 'completed',
  summary_metrics     JSONB       NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Evaluation Results per item
CREATE TABLE IF NOT EXISTS eval_results (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id              UUID        NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
  tenant_id           VARCHAR(255) NOT NULL,
  benchmark_type      VARCHAR(100) NOT NULL,
  test_item_id        VARCHAR(255),
  passed              BOOLEAN     NOT NULL DEFAULT true,
  score               NUMERIC(5, 4),
  details             JSONB       NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_golden_datasets_tenant_category ON golden_datasets(tenant_id, category);
CREATE INDEX IF NOT EXISTS idx_eval_runs_tenant_created ON eval_runs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_eval_results_run ON eval_results(run_id);
