-- agent-registry initial schema (SPEC + brief §6).
-- Conventions: public ids are prefixed ULIDs (TEXT); timestamps are RFC 3339 UTC strings;
-- secrets (session ids, challenge tokens) are stored only as SHA-256 hex digests.
-- Deviation from brief §6: agents.level is not stored; it is derived from organizations.verification_level
-- so the two can never disagree.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  github_id     INTEGER NOT NULL UNIQUE,
  github_login  TEXT NOT NULL,
  email         TEXT,
  role          TEXT NOT NULL DEFAULT 'builder' CHECK (role IN ('builder', 'admin')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX users_github_login ON users (github_login COLLATE NOCASE);

CREATE TABLE sessions (
  id_hash          TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at       TEXT NOT NULL,
  idle_expires_at  TEXT NOT NULL,
  ip_hash          TEXT,
  user_agent_hash  TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);

-- Short-lived OAuth state (10 min, single use). The PKCE verifier must be sent to GitHub in clear.
CREATE TABLE oauth_states (
  state_hash     TEXT PRIMARY KEY,
  code_verifier  TEXT NOT NULL,
  return_to      TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE organizations (
  id                   TEXT PRIMARY KEY,
  display_name         TEXT NOT NULL,
  legal_name           TEXT,
  primary_domain       TEXT NOT NULL,
  country              TEXT,
  registration_number  TEXT,
  abuse_contact_email  TEXT,
  -- NULL until a domain is verified.
  verification_level   TEXT CHECK (verification_level IN ('L0', 'L1', 'L2')),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  created_by           TEXT NOT NULL REFERENCES users (id),
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX organizations_primary_domain ON organizations (primary_domain);

CREATE TABLE org_members (
  org_id      TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX org_members_user ON org_members (user_id);

CREATE TABLE domain_verifications (
  id                TEXT PRIMARY KEY,
  org_id            TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  domain            TEXT NOT NULL,
  method            TEXT NOT NULL CHECK (method IN ('dns_txt', 'well_known')),
  token_hash        TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'expired', 'lapsed')),
  verified_at       TEXT,
  last_checked_at   TEXT,
  failing_since     TEXT,
  expires_at        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX domain_verifications_org ON domain_verifications (org_id);
-- A domain can be verified by only one organization at a time.
CREATE UNIQUE INDEX domain_verifications_verified_domain ON domain_verifications (domain) WHERE status = 'verified';

CREATE TABLE company_verifications (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  submitted_data  TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_by    TEXT NOT NULL REFERENCES users (id),
  reviewer_id     TEXT REFERENCES users (id),
  review_notes    TEXT,
  decided_at      TEXT,
  created_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX company_verifications_one_pending ON company_verifications (org_id) WHERE status = 'pending';
CREATE INDEX company_verifications_status ON company_verifications (status, created_at);

CREATE TABLE agents (
  id                    TEXT PRIMARY KEY,
  org_id                TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  description           TEXT,
  homepage_url          TEXT,
  cimd_url              TEXT NOT NULL UNIQUE,
  cimd_lookup_key       TEXT NOT NULL UNIQUE,
  issuer_url            TEXT UNIQUE,
  issuer_lookup_key     TEXT UNIQUE,
  jwks                  TEXT,
  cimd_document_sha256  TEXT NOT NULL,
  cimd_checked_at       TEXT NOT NULL,
  cimd_failing_since    TEXT,
  cimd_changed_at       TEXT,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  revoked_at            TEXT,
  created_by            TEXT NOT NULL REFERENCES users (id),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE INDEX agents_org ON agents (org_id);
CREATE INDEX agents_status ON agents (status);

CREATE TABLE revocations (
  id            TEXT PRIMARY KEY,
  subject_type  TEXT NOT NULL CHECK (subject_type IN ('agent', 'org')),
  subject_id    TEXT NOT NULL,
  reason_code   TEXT NOT NULL,
  note          TEXT,
  actor_id      TEXT NOT NULL REFERENCES users (id),
  created_at    TEXT NOT NULL
);
CREATE INDEX revocations_subject ON revocations (subject_type, subject_id);

CREATE TABLE abuse_reports (
  id                TEXT PRIMARY KEY,
  agent_id          TEXT NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  reporter_contact  TEXT,
  category          TEXT NOT NULL,
  description       TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'triaged', 'closed')),
  reporter_ip_hash  TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX abuse_reports_status ON abuse_reports (status, created_at);

CREATE TABLE log_entries (
  seq          INTEGER PRIMARY KEY,
  entry_type   TEXT NOT NULL,
  subject_id   TEXT NOT NULL,
  entry_json   TEXT NOT NULL,
  entry_hash   TEXT NOT NULL UNIQUE,
  prev_hash    TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE log_checkpoints (
  seq                INTEGER PRIMARY KEY,
  root_hash          TEXT NOT NULL,
  signed_checkpoint  TEXT NOT NULL,
  created_at         TEXT NOT NULL
);

CREATE TABLE audit_events (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT,
  action      TEXT NOT NULL,
  target      TEXT NOT NULL,
  metadata    TEXT NOT NULL DEFAULT '{}',
  ip_hash     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX audit_events_created ON audit_events (created_at);
CREATE INDEX audit_events_target ON audit_events (target);

-- Public halves of feed signing keys. Private keys live only in Workers secrets.
CREATE TABLE signing_keys (
  kid                 TEXT PRIMARY KEY,
  public_jwk          TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('active', 'next', 'retired')),
  not_before          TEXT NOT NULL,
  not_after           TEXT NOT NULL,
  root_certification  TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

-- Singleton row tracking the published feed.
CREATE TABLE feed_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  serial       INTEGER NOT NULL,
  dirty        INTEGER NOT NULL CHECK (dirty IN (0, 1)),
  issued_at    TEXT,
  expires_at   TEXT,
  jws_sha256   TEXT,
  updated_at   TEXT NOT NULL
);
INSERT INTO feed_state (id, serial, dirty, updated_at) VALUES (1, 0, 1, '1970-01-01T00:00:00Z');

CREATE TABLE rate_limits (
  bucket      TEXT PRIMARY KEY,
  count       INTEGER NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX rate_limits_expires ON rate_limits (expires_at);

CREATE TABLE idempotency_keys (
  key_hash     TEXT PRIMARY KEY,
  status_code  INTEGER NOT NULL,
  body         TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX idempotency_keys_expires ON idempotency_keys (expires_at);
