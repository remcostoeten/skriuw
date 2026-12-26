ALTER TABLE workspace_tasks ADD COLUMN reminder_time TEXT;
ALTER TABLE workspace_tasks ADD COLUMN reminder_enabled INTEGER NOT NULL DEFAULT 0;
