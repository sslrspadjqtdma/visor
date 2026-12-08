// F22 리마인더: 문장을 읽어 알림을 맞추고, 보여 주고, 취소한다. 울리는 일은 서비스 워커(reminder-alarm.js)가 한다.
// 화면을 쓰지 않아 새 탭(actions.js)과 폰 명령(phone.js)이 함께 쓴다.
import { get, update } from './storage.js';
import { runSkill } from './router.js';
import { isDate, isTime } from './skills.js';
import { dateKey } from './utils.js';

export const NO_REMINDERS = '예약된 알림이 없어요';
const MAX = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AHEAD_MS = 366 * DAY_MS;

export async function listReminders() {
  return (await get('reminders')).sort((a, b) => a.at - b.at);
}

export const cancelReminders = (ids) => update('reminders', (list) => list.filter((r) => !ids.includes(r.id)));

// 오늘 17:00, 내일 09:00, 12월 10일 (목) 09:00
const dayFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
export function whenLabel({ at }) {
  const d = new Date(at);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = { [dateKey()]: '오늘', [dateKey(tomorrow)]: '내일' }[dateKey(d)] ?? dayFormat.format(d);
  const missed = at < Date.now() ? ' (울리지 못함)' : '';
  return `${day} ${d.toTimeString().slice(0, 5)}${missed}`;
}

const line = (r) => `- ${whenLabel(r)} ${r.title}`;

// 울릴 시각. 정할 수 없으면 0. now는 '30분 뒤' 같은 말의 기준.
export function timeOf({ minutes, date, time, exact }, now) {
  if (typeof minutes === 'number' && minutes > 0) return now.getTime() + Math.round(minutes * 60000);
  if (!isTime(time)) return 0;
  const at = new Date(`${isDate(date) ? date : dateKey(now)}T${time}`);
  if (at > now) return at.getTime();
  // 오후 1시에 "9시에 알려줘"라고 하면 오늘 밤 9시로 본다.
  if (!exact && at.getHours() < 12 && dateKey(at) === dateKey(now)) {
    const evening = new Date(at);
    evening.setHours(at.getHours() + 12);
    if (evening > now) return evening.getTime();
  }
  if (!date) at.setDate(at.getDate() + 1); // 오늘은 지났으니 내일
  return at.getTime();
}

async function add(items, now) {
  const found = (Array.isArray(items) ? items : []).map((raw) => ({
    title: (typeof raw?.title === 'string' && raw.title.replace(/\s+/g, ' ').trim().slice(0, 100)) || '알림',
    at: timeOf(raw ?? {}, now),
  }));
  const isOk = ({ at }) => at > Date.now() && at < Date.now() + MAX_AHEAD_MS;
  const good = found.filter(isOk).map((r) => ({ id: crypto.randomUUID(), ...r }));
  const bad = found.filter((r) => !isOk(r));

  let full = false;
  if (good.length) {
    await update('reminders', (list) => {
      full = list.length + good.length > MAX;
      return full ? list : [...list, ...good];
    });
  }
  if (full) return { lines: [`알림은 ${MAX}개까지 맞출 수 있어요. 필요 없는 알림을 취소해 주세요.`], error: true };
  const lines = good.length ? ['알림을 맞췄어요. 크롬이 켜져 있어야 울려요.', ...good.map(line)] : [];
  if (bad.length || !found.length) {
    const reason = bad.some((r) => r.at && r.at <= Date.now()) ? '이미 지난 시간이라' : '시간을 정하지 못해';
    lines.push(`${reason} 맞추지 못했어요. "30분 뒤 알려줘", "5시에 회의 알려줘"처럼 적어 주세요.`);
  }
  return { lines, error: !good.length };
}

// → { lines: 안내 문장, list: 함께 보여 줄 알림, error }
export async function runRemind(text, signal, now = new Date()) {
  const saved = await listReminders();
  const context = `## 맞춘 알림\n${saved.map((r, i) => `${i + 1}. ${whenLabel(r)} ${r.title}`).join('\n') || '(없음)'}`;
  const data = await runSkill('remind', text, { signal, json: true, dates: now, context });
  signal.throwIfAborted(); // 그사이 취소했으면 맞추지 않는다

  if (data?.action === 'repeat') return { lines: ['되풀이되는 알림은 아직 맞출 수 없어요. 한 번 울리는 알림으로 적어 주세요.'], error: true };
  if (data?.action === 'add') return add(data.items, now);

  if (data?.action === 'cancel') {
    const numbers = Array.isArray(data.cancel) ? data.cancel : [];
    const picked = saved.filter((_, i) => numbers.includes(i + 1));
    if (picked.length) {
      await cancelReminders(picked.map((r) => r.id));
      return { lines: ['알림을 취소했어요.', ...picked.map(line)] };
    }
    if (saved.length) return { lines: ['어떤 알림인지 찾지 못했어요.'], list: saved, error: true };
  }
  return { lines: [saved.length ? `예약된 알림 ${saved.length}개` : NO_REMINDERS], list: saved };
}

export function remindReply({ lines, list = [] }) {
  return [...lines, ...list.map(line)].join('\n');
}
