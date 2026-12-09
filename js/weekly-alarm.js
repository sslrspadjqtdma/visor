// F26 주간 리포트 자동 실행 (서비스 워커): 일요일 설정한 시각에 한 번 만들고, 켜 두었으면 폰으로도 보낸다.
import { get, onChange, update } from './storage.js';
import { sendToPhone } from './telegram.js';
import { seoul, weekOf, weekly } from './weekly.js';

const ALARM = 'weekly';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const timeOn = (day, time) => Date.parse(`${day}T${time}:00+09:00`);

// 일요일 그 시각부터 자정까지, 아직 안 했으면 실행한다. 늦게 켠 크롬에서도 일요일 안이면 만든다.
async function runIfDue() {
  const now = Date.now();
  const [today] = seoul(now);
  let due = false;
  const isDue = (s) => today === weekOf(now).to && now >= timeOn(today, s.rhythm.weekly) && s.lastWeekly !== today;
  if (!isDue(await get('settings'))) return;
  // 먼저 표시해, 두 번 불려도 한 번만 실행한다. 실패해도 다시 부르지 않는다.
  await update('settings', (s) => {
    due = isDue(s);
    return due ? { ...s, lastWeekly: today } : s;
  });
  if (!due) return;
  const { reply } = await weekly('', new AbortController().signal);
  const { telegram } = await get('settings');
  if (reply && telegram.weekly && telegram.token && telegram.chatId) await sendToPhone(reply);
}

// 다음 일요일에 알람을 맞춘다. 알람은 크롬을 껐다 켜면 없어질 수 있어 깨어날 때마다 확인한다.
async function sync() {
  const { rhythm } = await get('settings');
  const now = Date.now();
  let when = timeOn(weekOf(now).to, rhythm.weekly);
  if (when <= now) when += WEEK_MS;
  const alarm = await chrome.alarms.get(ALARM);
  if (alarm?.scheduledTime !== when) await chrome.alarms.create(ALARM, { when });
}

export const check = () =>
  runIfDue()
    .catch((e) => console.warn('주간 리포트:', e.message))
    .then(sync);

export function initWeekly() {
  chrome.alarms.onAlarm.addListener(({ name }) => name === ALARM && check());
  onChange('settings', (now, before) => now.rhythm.weekly !== before.rhythm.weekly && check());
  check();
}
