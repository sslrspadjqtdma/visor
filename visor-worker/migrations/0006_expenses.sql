-- 지출(일상 명령 "지출 커피 4500원"): 폰(봇)과 PC(확장 storage 'expenses')가 /sync로 같은 목록을 쓴다.
-- uid: 확장프로그램과 같은 id. updated_at: 고친 시각(ms), synced_at: Workers가 받은 시각(ms). 지우면 deleted만 표시한다.
-- 이미 배포한 D1에 한 번만 실행한다: npx.cmd wrangler d1 execute visor --remote --file=migrations/0006_expenses.sql
CREATE TABLE IF NOT EXISTS expenses (
  uid TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  amount INTEGER NOT NULL,
  date TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'phone',
  updated_at INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS expenses_date ON expenses (deleted, date);
CREATE INDEX IF NOT EXISTS expenses_synced ON expenses (synced_at);
