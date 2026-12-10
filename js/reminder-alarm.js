// F22 리마인더 울리기 (서비스 워커): 저장한 알림마다 chrome.alarms를 걸고, 시간이 되면 크롬 알림·음성·폰으로 알린다.
import { get, onChange, update } from './storage.js';
import { timeKey } from './utils.js';
import { speak } from './speech.js';
import { sendToPhone } from './telegram.js';

const PREFIX = 'remind:';
const LATE_MS = 2 * 60 * 1000; // 크롬이 꺼져 있다 이보다 늦게 깨어나면 울리지 않는다
const KEEP_MS = 24 * 60 * 60 * 1000; // 울리지 못한 알림을 목록에 남겨 두는 시간

const isLate = ({ at }) => Date.now() - at > LATE_MS;

// 저장소의 알림과 알람을 맞춘다. 알람은 크롬을 껐다 켜면 없어질 수 있어 깨어날 때마다 확인한다.
async function sync() {
  const list = await get('reminders');
  const alarms = (await chrome.alarms.getAll()).map((a) => a.name).filter((name) => name.startsWith(PREFIX));
  for (const name of alarms) {
    if (!list.some((r) => PREFIX + r.id === name)) await chrome.alarms.clear(name);
  }
  for (const r of list) {
    if (r.at <= Date.now()) await ring(r.id);
    else if (!alarms.includes(PREFIX + r.id)) await chrome.alarms.create(PREFIX + r.id, { when: r.at });
  }
  if (list.some((r) => Date.now() - r.at > KEEP_MS)) {
    await update('reminders', (all) => all.filter((r) => Date.now() - r.at <= KEEP_MS));
  }
}

// 먼저 목록에서 빼서, 두 번 불려도 한 번만 울린다.
async function ring(id) {
  let reminder = null;
  await update('reminders', (list) => {
    reminder = list.find((r) => r.id === id && !isLate(r)) ?? null;
    return reminder ? list.filter((r) => r.id !== id) : list;
  });
  if (!reminder) return;
  const { callName, voiceName, telegram } = await get('settings');
  const warn = (what) => (e) => console.warn(`리마인더 ${what}:`, e.message);
  await Promise.all([
    notify(reminder).catch(warn('알림')),
    speak(`${callName}, 알림이에요. ${reminder.title}`, voiceName).catch(warn('음성')),
    telegram.alerts && telegram.token && telegram.chatId && sendToPhone(`리마인더: ${reminder.title}`).catch(warn('폰')),
  ]);
}

const notify = ({ id, title, at }) =>
  chrome.notifications.create(PREFIX + id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('assets/icons/visor-128.png'),
    title,
    message: `VISOR 알림 · ${timeKey(new Date(at))}`,
    priority: 2,
    requireInteraction: true, // 닫을 때까지 남겨 둔다
  });

export function initReminders() {
  chrome.alarms.onAlarm.addListener(({ name }) => name.startsWith(PREFIX) && ring(name.slice(PREFIX.length)));
  chrome.notifications.onClicked.addListener((id) => id.startsWith(PREFIX) && chrome.notifications.clear(id));
  onChange('reminders', sync);
  sync();
}
