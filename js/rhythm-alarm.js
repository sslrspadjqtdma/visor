// 하루 리듬 알람 (서비스 워커): 시각이 되면 열려 있는 새 탭의 배지를 바로 바꾼다. 스킬을 실행하지는 않는다.
import { get, onChange } from './storage.js';
import { dateKey, seoulTime } from './utils.js';

const PREFIX = 'rhythm:';
const NAMES = ['brief', 'plan', 'close'];
const DAY_MS = 24 * 60 * 60 * 1000;

// 알람을 다시 맞춘다. 이름이 같은 알람은 새것으로 바뀌므로 여러 번 불러도 된다.
export async function syncRhythmAlarms() {
  const { rhythm } = await get('settings');
  const now = Date.now();
  for (const name of NAMES) {
    let when = seoulTime(dateKey(), rhythm[name]).getTime();
    if (when <= now) when += DAY_MS;
    await chrome.alarms.create(PREFIX + name, { when, periodInMinutes: 24 * 60 });
  }
}

export function initRhythmAlarms() {
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name.startsWith(PREFIX)) chrome.runtime.sendMessage({ type: 'rhythmDue' }).catch(() => {}); // 열린 화면이 없다
  });
  onChange('settings', (now, before) => NAMES.some((n) => now.rhythm[n] !== before.rhythm[n]) && syncRhythmAlarms());
}
