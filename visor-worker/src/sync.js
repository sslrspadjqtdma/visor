// F41 /sync: 확장프로그램과 일정·메모·지출을 주고받는다. 리마인더(kind 'remind')는 Workers에만 둔다.
// 같은 항목은 updatedAt(고친 시각, ms)이 나중인 쪽을 남기고, 지운 항목은 deleted로 표시한다.
// since: 확장프로그램이 마지막으로 받은 Workers 시각. 그 뒤에 Workers가 받은 것(synced_at)만 돌려준다.
import { seoulIso } from '../../js/utils.js';
import { inboxItems } from './inbox.js';
import { syncQueue } from './queue.js';

const MAX_ITEMS = 500; // 한 번에 받는 변경 수
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => v === null || (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v));
const isId = (v) => typeof v === 'string' && /^[\w-]{8,64}$/.test(v);
const isAt = (v) => Number.isSafeInteger(v) && v > 0;
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function scheduleRow(env, item, now) {
  if (!isId(item?.id) || !isAt(item.updatedAt)) return null;
  const deleted = Boolean(item.deleted);
  if (!deleted && (!text(item.title, 200) || !isDay(item.date) || !isTime(item.time ?? null))) return null;
  const iso = seoulIso();
  // 날짜·시간을 바꾸면 보낸 알림 표시를 지워 새 시각에 다시 알린다. 지울 때는 내용은 두고 deleted만 표시한다.
  return env.DB.prepare(
    `INSERT INTO schedules (uid, kind, title, date, time, done, deleted, source, created, updated, updated_at, synced_at)
     VALUES (?, 'schedule', ?, ?, ?, ?, ?, 'pc', ?, ?, ?, ?)
     ON CONFLICT(uid) DO UPDATE SET
       title = CASE WHEN excluded.deleted THEN schedules.title ELSE excluded.title END,
       date = CASE WHEN excluded.deleted THEN schedules.date ELSE excluded.date END,
       time = CASE WHEN excluded.deleted THEN schedules.time ELSE excluded.time END,
       done = CASE WHEN excluded.deleted THEN schedules.done ELSE excluded.done END,
       deleted = excluded.deleted,
       notified = CASE WHEN excluded.deleted OR (schedules.date IS excluded.date AND schedules.time IS excluded.time) THEN schedules.notified ELSE '' END,
       updated = excluded.updated, updated_at = excluded.updated_at, synced_at = excluded.synced_at
     WHERE excluded.updated_at > schedules.updated_at AND schedules.kind = 'schedule'`,
  ).bind(
    item.id,
    text(item.title, 200) || '(지움)',
    isDay(item.date) ? item.date : '1970-01-01',
    isTime(item.time ?? null) ? (item.time ?? null) : null,
    item.done ? 1 : 0,
    deleted ? 1 : 0,
    iso,
    iso,
    item.updatedAt,
    now,
  );
}

function memoRow(env, item, now) {
  if (!isId(item?.id) || !isAt(item.updatedAt)) return null;
  const deleted = Boolean(item.deleted);
  if (!deleted && !text(item.text, 15000)) return null;
  const iso = seoulIso();
  return env.DB.prepare(
    `INSERT INTO memos (uid, text, url, source, deleted, created, updated, updated_at, synced_at)
     VALUES (?, ?, ?, 'pc', ?, ?, ?, ?, ?)
     ON CONFLICT(uid) DO UPDATE SET
       text = CASE WHEN excluded.deleted THEN memos.text ELSE excluded.text END,
       url = CASE WHEN excluded.deleted THEN memos.url ELSE excluded.url END,
       deleted = excluded.deleted,
       updated = excluded.updated, updated_at = excluded.updated_at, synced_at = excluded.synced_at
     WHERE excluded.updated_at > memos.updated_at`,
  ).bind(item.id, text(item.text, 15000), text(item.url, 2000), deleted ? 1 : 0, text(item.created, 40) || iso, iso, item.updatedAt, now);
}

function expenseRow(env, item, now) {
  if (!isId(item?.id) || !isAt(item.updatedAt)) return null;
  const deleted = Boolean(item.deleted);
  const amount = Number(item.amount);
  const okAmount = Number.isSafeInteger(amount) && amount > 0 && amount <= 100000000;
  if (!deleted && (!text(item.title, 40) || !okAmount || !isDay(item.date))) return null;
  return env.DB.prepare(
    `INSERT INTO expenses (uid, title, amount, date, deleted, source, updated_at, synced_at)
     VALUES (?, ?, ?, ?, ?, 'pc', ?, ?)
     ON CONFLICT(uid) DO UPDATE SET
       title = CASE WHEN excluded.deleted THEN expenses.title ELSE excluded.title END,
       amount = CASE WHEN excluded.deleted THEN expenses.amount ELSE excluded.amount END,
       date = CASE WHEN excluded.deleted THEN expenses.date ELSE excluded.date END,
       deleted = excluded.deleted, updated_at = excluded.updated_at, synced_at = excluded.synced_at
     WHERE excluded.updated_at > expenses.updated_at`,
  ).bind(item.id, text(item.title, 40) || '(지움)', okAmount ? amount : 0, isDay(item.date) ? item.date : '1970-01-01', deleted ? 1 : 0, item.updatedAt, now);
}

// since 뒤에 Workers가 받은 변경. → { now, schedules, memos, expenses }
async function changesSince(env, since, now) {
  const [schedules, memos, expenses] = await env.DB.batch([
    env.DB.prepare(
      "SELECT uid, title, date, time, done, deleted, updated_at FROM schedules WHERE kind = 'schedule' AND uid IS NOT NULL AND synced_at > ? ORDER BY synced_at LIMIT ?",
    ).bind(since, MAX_ITEMS),
    env.DB.prepare('SELECT uid, text, url, created, deleted, updated_at FROM memos WHERE uid IS NOT NULL AND synced_at > ? ORDER BY synced_at LIMIT ?').bind(since, MAX_ITEMS),
    env.DB.prepare('SELECT uid, title, amount, date, deleted, updated_at FROM expenses WHERE synced_at > ? ORDER BY synced_at LIMIT ?').bind(since, MAX_ITEMS),
  ]);
  return {
    now,
    schedules: schedules.results.map((r) => ({
      id: r.uid,
      title: r.title,
      date: r.date,
      time: r.time,
      done: Boolean(r.done),
      deleted: Boolean(r.deleted),
      updatedAt: r.updated_at,
    })),
    memos: memos.results.map((r) => ({ id: r.uid, text: r.text, url: r.url, created: r.created, deleted: Boolean(r.deleted), updatedAt: r.updated_at })),
    expenses: expenses.results.map((r) => ({ id: r.uid, title: r.title, amount: r.amount, date: r.date, deleted: Boolean(r.deleted), updatedAt: r.updated_at })),
  };
}

const sinceOf = (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : -1); // 처음이면 -1(전부)

// GET /sync?since=ms → 변경만 받기. POST /sync { since, schedules, memos, expenses } → 올리고 변경 받기.
// F44·F45 inbox: since와 상관없이 아직 처리하지 않은 사진·파일을 모두 준다(PC가 꺼져 있던 동안 온 것도). POST의 inboxDone은 처리한 id.
// 확장프로그램이 PC→폰 보내기에 쓸 내 chat ID(wrangler secret CHAT_ID). 확장에 chat ID가 없을 때만 받아 저장한다.
// secret에 따옴표·줄바꿈·BOM이 섞여 들어가도 숫자 부분만 준다(그대로 주면 확장이 숫자가 아니라고 버린다).
const chatIdOf = (env) => String(env.CHAT_ID ?? '').match(/-?\d{5,20}/)?.[0] ?? '';

export async function sync(request, env) {
  const now = Date.now();
  if (request.method === 'GET') {
    return { ...(await changesSince(env, sinceOf(new URL(request.url).searchParams.get('since')), now)), inbox: await inboxItems(env), chatId: chatIdOf(env) };
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') throw Object.assign(new Error('JSON이 필요해요.'), { status: 400 });
  const schedules = Array.isArray(body.schedules) ? body.schedules.slice(0, MAX_ITEMS) : [];
  const memos = Array.isArray(body.memos) ? body.memos.slice(0, MAX_ITEMS) : [];
  const expenses = Array.isArray(body.expenses) ? body.expenses.slice(0, MAX_ITEMS) : [];
  const writes = [
    ...schedules.map((i) => scheduleRow(env, i, now)),
    ...memos.map((i) => memoRow(env, i, now)),
    ...expenses.map((i) => expenseRow(env, i, now)),
  ].filter(Boolean);
  if (writes.length) await env.DB.batch(writes);
  const inbox = await inboxItems(env, Array.isArray(body.inboxDone) ? body.inboxDone : []);
  return { ...(await changesSince(env, sinceOf(body.since), now)), accepted: writes.length, inbox, chatId: chatIdOf(env), queue: await syncQueue(env, body, now) };
}
