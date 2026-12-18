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

-- Review log: source of truth for the approve/reject admin page.
-- status values in agents: pending | active | review_required | unreachable | deprecated
CREATE TABLE IF NOT EXISTS agent_change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  old_data TEXT,
  new_data TEXT,
  change_type TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  reviewed INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS crawl_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_agents_status_last ON agents(status, last_crawled);
CREATE INDEX IF NOT EXISTS idx_change_reviewed ON agent_change_log(reviewed);
