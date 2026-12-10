-- F46 PC 작업 대기열: 작업을 넣은 시각(ms, 7일 지나면 지움)과 잠근 시각, 연결된 PC 목록.
-- 이미 배포한 D1에 한 번만 실행한다: npx.cmd wrangler d1 execute visor --remote --file=migrations/0004_queue.sql
ALTER TABLE queue ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE queue ADD COLUMN locked_at INTEGER NOT NULL DEFAULT 0;

-- PC마다 설정에서 정한 이름과 확장프로그램이 만든 무작위 id. allow: {sites: [{name, url}] 즐겨찾기, trusted: [호스트]} (바로 열어도 되는 주소)
CREATE TABLE IF NOT EXISTS pcs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  allow TEXT NOT NULL DEFAULT '{}',
  last_sync INTEGER NOT NULL DEFAULT 0
);
