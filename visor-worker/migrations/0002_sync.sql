-- F41 /sync: 확장프로그램과 같은 id(uid)로 맞추고, 나중에 고친 쪽(updated_at)을 남긴다.
-- updated_at: 마지막으로 고친 시각(ms, 고친 기기의 시계). synced_at: Workers가 받은 시각(ms). /sync?since=는 synced_at으로 찾는다.
-- 이미 배포한 D1에 한 번만 실행한다: npx.cmd wrangler d1 execute visor --remote --file=migrations/0002_sync.sql
ALTER TABLE schedules ADD COLUMN uid TEXT;
ALTER TABLE schedules ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schedules ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0;
UPDATE schedules SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS schedules_uid ON schedules (uid);
CREATE INDEX IF NOT EXISTS schedules_synced ON schedules (synced_at);

ALTER TABLE memos ADD COLUMN uid TEXT;
ALTER TABLE memos ADD COLUMN url TEXT NOT NULL DEFAULT ''; -- 메모를 고른 페이지 주소(확장프로그램 메모의 출처)
ALTER TABLE memos ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memos ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0;
UPDATE memos SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS memos_uid ON memos (uid);
CREATE INDEX IF NOT EXISTS memos_synced ON memos (synced_at);
