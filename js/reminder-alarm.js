// F22 리마인더 울리기 (서비스 워커): 저장한 알림마다 chrome.alarms를 걸고, 시간이 되면 크롬 알림·음성·폰으로 알린다.
import { get, onChange, update } from './storage.js';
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
    telegram.alerts && telegram.token && telegram.chatId && sendToPhone(`⏰ ${reminder.title}`).catch(warn('폰')),
  ]);
}

const notify = ({ id, title, at }) =>
  chrome.notifications.create(PREFIX + id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('assets/icons/visor-128.png'),
    title,
    message: `VISOR 알림 · ${new Date(at).toTimeString().slice(0, 5)}`,
    priority: 2,
    requireInteraction: true, // 닫을 때까지 남겨 둔다
  });

// 서비스 워커는 소리를 낼 수 없어, 보이지 않는 페이지(offscreen.html)가 읽는다. 여러 개면 차례로 읽는다.
// localOnly면 PC에 설치된 목소리로만 읽고, 그런 목소리가 없으면 대신 plain을 읽는다.
export const speak = (text, voiceName, options = {}) =>
  navigator.locks.request('visor:offscreen', async () => {
    await chrome.offscreen.closeDocument().catch(() => {}); // 지난번에 남은 것
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: '리마인더와 새 메일을 음성으로 읽습니다.',
    });
    try {
      const error = await chrome.runtime.sendMessage({ type: 'offscreen-speak', text, voiceName, ...options });
      if (error) console.warn('리마인더 음성:', error);
    } finally {
      await chrome.offscreen.closeDocument().catch(() => {});
    }
  });

export function initReminders() {
  chrome.alarms.onAlarm.addListener(({ name }) => name.startsWith(PREFIX) && ring(name.slice(PREFIX.length)));
  chrome.notifications.onClicked.addListener((id) => id.startsWith(PREFIX) && chrome.notifications.clear(id));
  onChange('reminders', sync);
  sync();
}
