// F11 시스템 바이탈 집계: AI 호출 수, Gemini 상태, 할 일 완료율. 화면을 쓰지 않아 서비스 워커에서도 쓴다. (화면은 vitals.js)
import { get, update } from './storage.js';
import { dateKey } from './utils.js';

const KEEP_DAYS = 8;
const WARN_RATIO = 0.8;

// 무료 한도는 미국 태평양 시간 자정에 초기화되므로 호출 수는 그 날짜로 센다.
export const quotaDay = (now = new Date()) => now.toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' });

// 'YYYY-MM-DD'의 전날
export function dayBefore(day) {
  const d = new Date(`${day}T00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// 최근 며칠 것만 남긴다.
const recent = (days) => Object.fromEntries(Object.entries(days).sort().slice(-KEEP_DAYS));

// 기록하지 못해도 AI 명령은 그대로 동작해야 한다.
const record = (change) => update('vitals', change).catch((e) => console.warn('바이탈:', e.message));

// ── AI 호출 수 ──

export function countCall() {
  const day = quotaDay();
  return record((v) => ({ ...v, calls: recent({ ...v.calls, [day]: (v.calls[day] ?? 0) + 1 }) }));
}

// 오늘 호출 수와 어제와의 차이. 어제까지의 기록이 없으면 diff는 null.
export function callStats(calls, now) {
  const today = quotaDay(now);
  const count = calls[today] ?? 0;
  const known = Object.keys(calls).some((day) => day < today);
  return { count, diff: known ? count - (calls[dayBefore(today)] ?? 0) : null };
}

// 경고할 호출 수. 따로 정하지 않았으면 무료 한도의 80%. 한도도 모르면 0.
export const warnCount = ({ callLimit, callWarn }) => callWarn || Math.ceil(callLimit * WARN_RATIO);

// ── Gemini 연결 상태 ──

// state: 'ok' | 'error' | 'quota'(오늘 한도를 다 씀)
export function setGemini(state, message = '') {
  return record((v) => ({ ...v, gemini: { state, message, at: Date.now() } }));
}

// 한도를 다 썼고 아직 초기화되지 않았는지
export const isSpent = (gemini, now) => gemini?.state === 'quota' && quotaDay(new Date(gemini.at)) === quotaDay(now);

// ── 할 일 완료율 ──

// PRIORITY FEED의 '오늘'과 '할 일'에 보이는 항목 가운데 끝낸 비율. 항목이 없으면 rate는 null.
export async function todoStats(now) {
  const today = dateKey(now);
  const items = (await get('schedules')).filter((i) => !i.time || i.date === today);
  const done = items.filter((i) => i.done).length;
  return { done, total: items.length, rate: items.length ? Math.round((done / items.length) * 100) : null };
}

// 내일 '어제 대비'를 보여 줄 수 있게 오늘 완료율을 남긴다.
export async function recordRate() {
  const now = new Date();
  const { rate } = await todoStats(now);
  const day = dateKey(now);
  return record((v) => {
    const { [day]: _, ...rest } = v.rates;
    return { ...v, rates: recent(rate === null ? rest : { ...rest, [day]: rate }) };
  });
}
