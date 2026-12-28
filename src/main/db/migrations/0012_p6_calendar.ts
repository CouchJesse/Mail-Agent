import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0012: Migration = {
  version: 12,
  name: 'p6_calendar',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE calendars (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        color TEXT NOT NULL DEFAULT 'bg-chart-1',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE calendar_events (
        id TEXT PRIMARY KEY,
        calendar_id TEXT NOT NULL,
        uid TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        organizer TEXT NOT NULL DEFAULT '',
        attendees_json TEXT NOT NULL DEFAULT '[]',
        start_at INTEGER NOT NULL,
        end_at INTEGER NOT NULL,
        all_day INTEGER NOT NULL DEFAULT 0,
        reminder_minutes INTEGER,
        rrule TEXT,
        source TEXT NOT NULL DEFAULT 'local',
        source_message_id TEXT,
        ics_sequence INTEGER NOT NULL DEFAULT 0,
        cancelled INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_calendar_events_calendar_time ON calendar_events(calendar_id, start_at);
      CREATE INDEX idx_calendar_events_time ON calendar_events(start_at);
      CREATE UNIQUE INDEX idx_calendar_events_uid ON calendar_events(calendar_id, uid) WHERE uid IS NOT NULL;

      INSERT INTO calendars(id, name, color, sort_order, is_default, created_at, updated_at)
      VALUES ('cal_default', '我的日历', 'bg-chart-1', 1, 1, 1, 1);
    `)
  },
}
