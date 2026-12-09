CREATE TABLE push_subscription (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES "session"(id) ON DELETE CASCADE,
  session_expires_at INTEGER NOT NULL,
  endpoint TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX push_subscription_user_idx ON push_subscription(user_id);
CREATE INDEX push_subscription_session_idx ON push_subscription(session_id);

CREATE TABLE push_reminder (
  id INTEGER PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES push_subscription(id) ON DELETE CASCADE,
  fire_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX push_reminder_fire_idx ON push_reminder(fire_at);
CREATE INDEX push_reminder_subscription_idx ON push_reminder(subscription_id);
