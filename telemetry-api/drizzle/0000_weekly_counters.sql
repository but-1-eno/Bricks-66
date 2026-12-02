CREATE TABLE telemetry_weekly_counters (
  week_start TEXT NOT NULL,
  metric TEXT NOT NULL,
  bucket TEXT NOT NULL,
  contributions INTEGER NOT NULL CHECK (contributions > 0),
  PRIMARY KEY (week_start, metric, bucket)
) WITHOUT ROWID;
