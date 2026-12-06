PRAGMA foreign_keys=ON;
BEGIN;
CREATE TABLE google_workspace_connections (
 integration_id TEXT PRIMARY KEY REFERENCES integrations(id) ON DELETE CASCADE,
 service TEXT NOT NULL CHECK(service IN ('gmail','calendar','classroom','drive')),
 adapter TEXT NOT NULL CHECK(adapter IN ('gasapi','official_mcp','official_cli','mock')),
 policy_status TEXT NOT NULL DEFAULT 'unverified' CHECK(policy_status IN ('unverified','allowed','blocked')),
 read_allowed INTEGER NOT NULL DEFAULT 0 CHECK(read_allowed IN (0,1)),
 retention_allowed INTEGER NOT NULL DEFAULT 0 CHECK(retention_allowed IN (0,1)),
 ai_transfer_allowed INTEGER NOT NULL DEFAULT 0 CHECK(ai_transfer_allowed IN (0,1)),
 capabilities_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(capabilities_json)),
 last_diagnosed_at INTEGER, upstream_version TEXT,
 CHECK(policy_status='allowed' OR (read_allowed=0 AND retention_allowed=0 AND ai_transfer_allowed=0))
);
CREATE TABLE classroom_courses (
 integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
 course_id TEXT NOT NULL, name TEXT, last_synced_at INTEGER NOT NULL, expires_at INTEGER,
 PRIMARY KEY(integration_id,course_id)
);
CREATE TABLE classroom_coursework (
 integration_id TEXT NOT NULL, course_id TEXT NOT NULL, coursework_id TEXT NOT NULL,
 task_id TEXT UNIQUE REFERENCES tasks(id) ON DELETE SET NULL,
 title TEXT, source_url TEXT, due_at INTEGER, due_date TEXT, upstream_updated_at INTEGER,
 submission_state TEXT NOT NULL DEFAULT 'unknown' CHECK(submission_state IN ('unknown','NEW','CREATED','TURNED_IN','RETURNED','RECLAIMED_BY_STUDENT')),
 late INTEGER CHECK(late IN (0,1)), submission_checked_at INTEGER, last_synced_at INTEGER NOT NULL, expires_at INTEGER,
 PRIMARY KEY(integration_id,course_id,coursework_id),
 FOREIGN KEY(integration_id,course_id) REFERENCES classroom_courses(integration_id,course_id) ON DELETE CASCADE,
 CHECK(due_at IS NULL OR due_date IS NULL)
);
COMMIT;
