-- INBOX 면: 받은 것(inbox)·보낸 것(outbox)을 30일 동안 보여 준다. 파일 본체는 저장하지 않고 텔레그램 file_id만 둔다.
-- saved_by: 이 PC에 저장한 PC id 목록(JSON 배열). hidden: [목록에서 지우기]로 숨겼으면 1.
-- outbox kind: 'file'·'image'(file_id), 'summary'(body 본문), 'link'(url 주소).
-- 이미 배포한 D1에 한 번만 실행한다: npx.cmd wrangler d1 execute visor --remote --file=migrations/0005_box.sql
ALTER TABLE inbox ADD COLUMN saved_by TEXT NOT NULL DEFAULT '[]';
ALTER TABLE inbox ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS inbox_at ON inbox (at);

CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  file_id TEXT,
  body TEXT,
  url TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  saved_by TEXT NOT NULL DEFAULT '[]',
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS outbox_at ON outbox (at);
