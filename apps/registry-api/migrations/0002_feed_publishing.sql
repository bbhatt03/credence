-- M3: feed publishing bookkeeping and system-driven suspensions.

-- Every change bumps change_counter; a publish records the counter it covered, so a change that lands
-- while a feed is being built is never lost (dirty stays set).
ALTER TABLE feed_state ADD COLUMN change_counter INTEGER NOT NULL DEFAULT 0;
ALTER TABLE feed_state ADD COLUMN published_change_counter INTEGER NOT NULL DEFAULT -1;
-- Single-publisher lease: prevents a slow publisher from overwriting a newer feed with a lower serial.
ALTER TABLE feed_state ADD COLUMN publishing_until TEXT NOT NULL DEFAULT '1970-01-01T00:00:00Z';
ALTER TABLE feed_state ADD COLUMN log_checkpoint_seq INTEGER;

-- Set when the registry itself suspended an agent after failed re-checks ('cimd_unreachable' or
-- 'domain_lapsed'); such agents are reinstated automatically when checks pass again. Admin
-- suspensions leave this NULL and are never auto-reinstated.
ALTER TABLE agents ADD COLUMN system_suspension_reason TEXT
  CHECK (system_suspension_reason IN ('cimd_unreachable', 'domain_lapsed'));

CREATE INDEX agents_cimd_checked ON agents (cimd_checked_at);
CREATE INDEX domain_verifications_checked ON domain_verifications (status, last_checked_at);
