-- F41 Workers 허브 D1. 시각 글자는 모두 서울 시각 ISO(YYYY-MM-DDTHH:MM:SS+09:00).
-- 새로 만들 때는 이 파일 다음에 migrations/0002_sync.sql(F41 /sync 열), 0003_inbox.sql(F44·F45), 0004_queue.sql(F46), 0005_box.sql(INBOX 면), 0006_expenses.sql(지출)도 실행한다.

-- 일정·할 일(kind 'schedule')과 리마인더(kind 'remind'). time이 NULL이면 할 일.
-- notified: 보낸 알림 표시('pre' 미리, 'due' 정시)를 쉼표로 이어 적는다.
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'schedule',
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  notified TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'phone',
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS schedules_due ON schedules (done, deleted, date, time);

CREATE TABLE IF NOT EXISTS memos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'phone',
  deleted INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

-- F46 PC 작업 대기열. F41에서는 표만 만든다.
CREATE TABLE IF NOT EXISTS queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,              -- open | file | claude
  payload TEXT NOT NULL DEFAULT '{}',
  target TEXT NOT NULL DEFAULT 'any',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | locked | done | expired
  locked_by TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS queue_status ON queue (status, target);
