-- F44·F45 inbox: 텔레그램으로 받은 사진(kind 'scan')·파일(kind 'file'). 파일 본체는 저장하지 않고 텔레그램 file_id만 둔다.
-- scan: 사진 스캔 결과 JSON {type, name, name_en, summary, confidence, sure, unknown, category, query, wiki}. 파일이나 스캔 실패면 NULL.
-- at: 받은 시각(ms). done: 확장프로그램이 내려받아 처리했으면 1.
-- 이미 배포한 D1에 한 번만 실행한다: npx.cmd wrangler d1 execute visor --remote --file=migrations/0003_inbox.sql
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  file_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  scan TEXT,
  at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS inbox_done ON inbox (done, at);
