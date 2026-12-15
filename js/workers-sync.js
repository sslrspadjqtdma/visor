// F41 Workers 동기화 (서비스 워커): 일정·메모·지출을 Workers(D1)와 주고받는다.
// 로컬에 먼저 저장하고(schedule-data.js·memo.js는 그대로), 여기서 바뀐 것을 찾아 올린 뒤 Workers의 변경을 받는다.
// 같은 항목은 나중에 고친 쪽(updatedAt)을 남기고, 지운 항목은 deleted로 알린다. 리마인더·Vault의 다른 문서는 주고받지 않는다.
import { get, update } from './storage.js';
import { editMemo, memoText, saveMemo } from './memo.js';
import { deleteDocs } from './vault.js';
import { receiveInbox } from './phone-inbox.js';
import { pcInfo, receiveQueue } from './phone-queue.js';
import { dateKey } from './utils.js';

const LOCK = 'visor:workers-sync';
const TIMEOUT_MS = 15000;
const OVERLAP_MS = 2000; // 같은 순간에 받은 변경을 놓치지 않게 since를 조금 앞당긴다

// 주고받는 모양. 이것이 바뀌면 고친 것으로 본다.
const scheduleData = (i) => ({ id: i.id, title: i.title, date: i.date, time: i.time ?? null, done: Boolean(i.done) });
const memoData = (d) => ({ id: d.syncId, text: memoText(d), url: d.source ?? '' });
const expenseData = (e) => ({ id: e.id, title: e.title, amount: e.amount, date: e.date });
const shape = (data) => JSON.stringify(data);

// 지금 로컬 일정·메모·지출 → Map { 's:id' | 'm:id' | 'e:id': data }. syncId가 없는 메모에는 붙인다.
async function localItems() {
  await update('vault', (list) =>
    list.some((d) => d.type === 'memo' && !d.syncId) ? list.map((d) => (d.type === 'memo' && !d.syncId ? { ...d, syncId: crypto.randomUUID() } : d)) : list,
  );
  const [schedules, vault, expenses] = await Promise.all([get('schedules'), get('vault'), get('expenses')]);
  const items = new Map();
  for (const i of schedules) items.set(`s:${i.id}`, scheduleData(i));
  for (const d of vault) if (d.type === 'memo') items.set(`m:${d.syncId}`, { ...memoData(d), created: d.created });
  for (const e of expenses ?? []) if (e?.id) items.set(`e:${e.id}`, expenseData(e));
  return items;
}

const comparable = ({ created, ...data }) => data; // 메모의 만든 시각은 기기마다 달라 비교하지 않는다

// 지난번과 모양이 달라진 것·없어진 것을 pending에 담는다. → pending 수
async function collect() {
  const items = await localItems();
  const now = Date.now();
  const state = await update('workersSync', (s) => {
    const known = { ...s.known };
    const pending = { ...s.pending };
    for (const [key, data] of items) {
      const next = shape(comparable(data));
      if (known[key] === next) continue;
      known[key] = next;
      pending[key] = { ...data, updatedAt: now };
    }
    for (const key of Object.keys(known)) {
      if (items.has(key)) continue;
      delete known[key];
      pending[key] = { id: key.slice(2), deleted: true, updatedAt: now };
    }
    return { ...s, known, pending };
  });
  return Object.keys(state.pending).length;
}

// Workers에서 받은 변경을 로컬에 넣는다. 받은 뒤 로컬에서 또 고친 항목은 건드리지 않는다(다음에 올린다).
async function applyRemote({ schedules = [], memos = [], expenses = [] }, known) {
  const touched = new Set();
  const localNow = await localItems();
  const untouched = (key) => !localNow.has(key) || known[key] === shape(comparable(localNow.get(key)));

  const sched = schedules.filter((r) => untouched(`s:${r.id}`));
  if (sched.length) {
    await update('schedules', (list) => {
      let next = list;
      for (const r of sched) {
        touched.add(`s:${r.id}`);
        const old = next.find((i) => i.id === r.id);
        if (r.deleted) next = next.filter((i) => i.id !== r.id);
        else {
          const item = { ...old, id: r.id, title: r.title, date: r.date, time: r.time ?? null, done: r.done, doneAt: r.done ? (old?.doneAt ?? dateKey()) : null };
          next = old ? next.map((i) => (i.id === r.id ? item : i)) : [...next, item];
        }
      }
      return next;
    });
  }

  const spent = expenses.filter((r) => untouched(`e:${r.id}`));
  if (spent.length) {
    await update('expenses', (list) => {
      let next = list;
      for (const r of spent) {
        touched.add(`e:${r.id}`);
        if (r.deleted) next = next.filter((e) => e.id !== r.id);
        else {
          const item = { id: r.id, title: r.title, amount: r.amount, date: r.date };
          next = next.some((e) => e.id === r.id) ? next.map((e) => (e.id === r.id ? item : e)) : [...next, item];
        }
      }
      return next;
    });
  }

  const vault = await get('vault');
  for (const r of memos) {
    const key = `m:${r.id}`;
    if (!untouched(key)) continue;
    touched.add(key);
    const doc = vault.find((d) => d.type === 'memo' && d.syncId === r.id);
    if (r.deleted) {
      if (doc) await deleteDocs([doc]);
    } else if (!doc) await saveMemo({ text: r.text, url: r.url, syncId: r.id });
    else if (memoText(doc) !== r.text) await editMemo(doc, r.text);
  }
  return touched;
}

// 받은 항목은 지금 로컬 모양을 known에 적어, 다음에 다시 올리지 않는다.
async function remember(touched, sent) {
  const items = await localItems();
  await update('workersSync', (s) => {
    const known = { ...s.known };
    const pending = { ...s.pending };
    for (const key of touched) {
      if (items.has(key)) known[key] = shape(comparable(items.get(key)));
      else delete known[key];
    }
    // 올린 뒤 또 고치지 않은 것만 pending에서 뺀다.
    for (const [key, item] of Object.entries(sent)) if (pending[key]?.updatedAt === item.updatedAt) delete pending[key];
    return { ...s, known, pending };
  });
}

async function request(url, token, body) {
  const res = await fetch(`${url.replace(/\/+$/, '')}/sync`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 401) throw new Error('API_TOKEN이 맞지 않아요.');
  if (!res.ok) throw new Error(`Workers 오류(${res.status})`);
  return res.json();
}

// PC→폰 보내기: 확장에 chat ID가 없고 Workers 연동 중이면 Workers의 CHAT_ID를 저장한다. 설정 백업(backup.js SETTINGS)에는 telegram이 없고, 값은 로그에 남기지 않는다.
export const readChatId = (value) => String(value ?? '').match(/-?\d{5,20}/)?.[0] ?? '';

async function takeChatId(chatId) {
  const id = readChatId(chatId);
  if (!id) return;
  const { telegram } = await get('settings');
  if (!telegram.workers || telegram.chatId) return;
  await update('settings', (s) => (s.telegram.workers && !s.telegram.chatId ? { ...s, telegram: { ...s.telegram, chatId: id } } : s));
}

// onlyChanged면 올릴 것이 있을 때만 연결한다(로컬에서 고친 직후). 아니면 받기도 한다(1분마다·새 탭).
// 동기화 중에 또 부르면(실시간 신호가 그사이 왔으면) 끝난 뒤 한 번 더 받는다. 그래야 신호를 놓치지 않는다.
let again = false;

export async function syncWorkers({ onlyChanged = false } = {}) {
  const { telegram, workersUrl, workersToken } = await get('settings');
  if (!telegram.workers || !workersUrl || !workersToken) return;
  let ran = false;
  await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) {
      if (!onlyChanged) again = true;
      return;
    }
    ran = true;
    again = false;
    const count = await collect();
    if (onlyChanged && !count) return;
    const { since, pending, known, inboxDone = [], queueDone = [] } = await get('workersSync');
    const pc = await pcInfo();
    const pick = (p) => Object.fromEntries(Object.entries(pending).filter(([key]) => key.startsWith(p)));
    const sent = pending;
    let data;
    try {
      data = await request(workersUrl, workersToken, {
        since,
        schedules: Object.values(pick('s:')),
        memos: Object.values(pick('m:')),
        expenses: Object.values(pick('e:')), // 지출(폰 봇과 같은 목록)
        inboxDone, // F44·F45 처리한 폰 사진·파일. Workers가 done으로 표시한다
        pc, // F46 이 PC 등록(이름·즐겨찾기·신뢰한 사이트)
        queueDone, // F46 처리한 PC 작업
      });
    } catch (e) {
      console.warn('Workers 동기화:', e.message);
      await update('workersSync', (s) => ({ ...s, error: e.name === 'TimeoutError' ? 'Workers가 답하지 않아요.' : e.message }));
      return;
    }
    await takeChatId(data.chatId);
    const touched = await applyRemote(data, known);
    await remember(touched, sent);
    // 보낸 inboxDone은 Workers가 표시했으므로 빼고, 이번에 처리한 것을 다음 /sync 때 알린다.
    let received = [];
    let inboxError = '';
    try {
      received = await receiveInbox(data.inbox ?? [], inboxDone);
    } catch (e) {
      inboxError = e.message;
    }
    let opened = [];
    try {
      opened = await receiveQueue(data.queue ?? [], queueDone);
    } catch (e) {
      console.warn('폰 작업:', e.message);
    }
    await update('workersSync', (s) => ({
      ...s,
      since: Math.max(-1, data.now - OVERLAP_MS),
      at: Date.now(),
      error: inboxError,
      inboxDone: [...(s.inboxDone ?? []).filter((id) => !inboxDone.includes(id)), ...received],
      queueDone: [...(s.queueDone ?? []).filter((id) => !queueDone.includes(id)), ...opened],
    }));
  });
  if (ran && again) {
    again = false;
    await syncWorkers();
  }
}

// 설정의 [Workers에서 가져오기]: GET /sync로 Workers의 CHAT_ID를 받아 저장한다. → { ok, message }
export async function fetchChatId() {
  const { workersUrl, workersToken } = await get('settings');
  if (!workersUrl || !workersToken) return { ok: false, message: '먼저 아래 Workers 주소와 API_TOKEN을 넣어 주세요.' };
  let data;
  try {
    const res = await fetch(`${workersUrl.replace(/\/+$/, '')}/sync?since=${Date.now()}`, { headers: { Authorization: `Bearer ${workersToken}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ok: false, message: res.status === 401 ? 'API_TOKEN이 맞지 않아요.' : `Workers 오류(${res.status})가 났어요.` };
    data = await res.json();
  } catch {
    return { ok: false, message: 'Workers에 연결하지 못했어요. 주소와 인터넷 연결을 확인하세요.' };
  }
  if (!('chatId' in data)) return { ok: false, message: 'Workers가 chat ID를 주지 않아요. 최신 Workers를 배포했는지 확인하세요.' };
  const id = readChatId(data.chatId);
  if (!id) return { ok: false, message: 'Workers의 CHAT_ID가 비었거나 숫자가 아니에요. wrangler secret put CHAT_ID로 다시 넣어 주세요.' };
  await update('settings', (s) => ({ ...s, telegram: { ...s.telegram, chatId: id } }));
  return { ok: true, message: 'chat ID를 가져왔어요.' };
}

// 설정의 [연결 테스트]: /health에 토큰을 보내 본다. → { ok, message }
export async function testWorkers(url, token) {
  if (!/^https:\/\/[^/\s]+/.test(url)) return { ok: false, message: 'https://로 시작하는 Workers 주소를 넣어 주세요.' };
  if (!token) return { ok: false, message: 'API_TOKEN을 넣어 주세요.' };
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/health`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return { ok: true, message: '연결됐어요.' };
    return { ok: false, message: res.status === 401 ? 'API_TOKEN이 맞지 않아요.' : `Workers 오류(${res.status})가 났어요. 주소를 확인하세요.` };
  } catch {
    return { ok: false, message: 'Workers에 연결하지 못했어요. 주소와 인터넷 연결을 확인하세요.' };
  }
}
