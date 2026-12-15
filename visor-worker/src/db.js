// D1 읽기·쓰기. 날짜는 'YYYY-MM-DD', 시각은 'HH:MM'(서울).
import { seoulIso } from '../../js/utils.js';

// F9: 제목·날짜·시간이 같은 끝내지 않은 일은 다시 넣지 않는다. → { id, added }
export async function addSchedule(env, { kind = 'schedule', title, date, time = null }) {
  const same = await env.DB.prepare(
    'SELECT id FROM schedules WHERE kind = ? AND title = ? AND date = ? AND time IS ? AND done = 0 AND deleted = 0',
  )
    .bind(kind, title, date, time)
    .first();
  if (same) return { id: same.id, added: false };
  const now = seoulIso();
  const at = Date.now(); // F41 /sync: 폰에서 더한 일정도 확장프로그램이 가져가게 uid·고친 시각·받은 시각을 둔다
  const { meta } = await env.DB.prepare(
    'INSERT INTO schedules (kind, title, date, time, created, updated, uid, updated_at, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(kind, title, date, time, now, now, crypto.randomUUID(), at, at)
    .run();
  return { id: meta.last_row_id, added: true };
}

// from~to 날짜의 끝내지 않은 일정·할 일(리마인더 제외), 날짜·시간 순
export async function listSchedules(env, from, to) {
  const { results } = await env.DB.prepare(
    "SELECT id, title, date, time FROM schedules WHERE kind = 'schedule' AND done = 0 AND deleted = 0 AND date BETWEEN ? AND ? ORDER BY date, time IS NULL, time",
  )
    .bind(from, to)
    .all();
  return results;
}

// 앞으로 울릴 리마인더
export async function listReminders(env, today) {
  const { results } = await env.DB.prepare(
    "SELECT id, title, date, time FROM schedules WHERE kind = 'remind' AND done = 0 AND deleted = 0 AND date >= ? ORDER BY date, time",
  )
    .bind(today)
    .all();
  return results;
}

// 알림 대상: from~to 날짜의 시간 있는 끝내지 않은 일
export async function dueCandidates(env, from, to) {
  const { results } = await env.DB.prepare(
    'SELECT id, kind, title, date, time, notified FROM schedules WHERE done = 0 AND deleted = 0 AND time IS NOT NULL AND date BETWEEN ? AND ?',
  )
    .bind(from, to)
    .all();
  return results;
}

export async function markNotified(env, id, flags, finish = false) {
  await env.DB.prepare('UPDATE schedules SET notified = ?, done = CASE WHEN ? THEN 1 ELSE done END, updated = ? WHERE id = ?')
    .bind(flags, finish ? 1 : 0, seoulIso(), id)
    .run();
}

export async function addMemo(env, text, source = 'phone') {
  const now = seoulIso();
  const at = Date.now();
  const { meta } = await env.DB.prepare('INSERT INTO memos (text, source, created, updated, uid, updated_at, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(text, source, now, now, crypto.randomUUID(), at, at)
    .run();
  return meta.last_row_id;
}

// 폰 recall: 낱말이 하나라도 든 메모를 최근 것부터 limit개. → [{ text, url, created }]
export async function searchMemos(env, words, limit = 5) {
  const terms = words.filter(Boolean).slice(0, 5);
  if (!terms.length) return [];
  const where = terms.map(() => "text LIKE ? ESCAPE '\\'").join(' OR ');
  const like = (w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { results } = await env.DB.prepare(`SELECT text, url, created FROM memos WHERE deleted = 0 AND (${where}) ORDER BY id DESC LIMIT ?`)
    .bind(...terms.map(like), limit * 3)
    .all();
  return results;
}

export async function countMemos(env) {
  return (await env.DB.prepare('SELECT COUNT(*) AS n FROM memos WHERE deleted = 0').first())?.n ?? 0;
}

// 지출: 폰(봇)에서 기록하면 PC가 /sync로 받는다(js/workers-sync.js). updated_at·synced_at은 같은 지금 시각(ms).
export async function addExpense(env, { id, title, amount, date }) {
  const now = Date.now();
  await env.DB.prepare("INSERT INTO expenses (uid, title, amount, date, deleted, source, updated_at, synced_at) VALUES (?, ?, ?, ?, 0, 'phone', ?, ?)")
    .bind(id, title, amount, date, now, now)
    .run();
  return { id, title, amount, date };
}

export async function listExpenses(env, from, to) {
  const { results } = await env.DB.prepare('SELECT uid AS id, title, amount, date FROM expenses WHERE deleted = 0 AND date BETWEEN ? AND ? ORDER BY date')
    .bind(from, to)
    .all();
  return results;
}
