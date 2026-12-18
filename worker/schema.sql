-- AIeee.net directory: D1 schema
-- Apply with: npx wrangler d1 execute aieee-directory --remote --file=worker/schema.sql

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  name TEXT,
  description TEXT,
  category TEXT,
  pricing_model TEXT,
  price_text TEXT,
  features TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  confidence TEXT,
  source TEXT,
  last_crawled TIMESTAMP,
  next_check TIMESTAMP,
  consecutive_failures INTEGER DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS review_queue (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  current_json TEXT,
  proposed_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS crawl_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_agents_next_check ON agents(next_check);
CREATE INDEX IF NOT EXISTS idx_review_status ON review_queue(status);
