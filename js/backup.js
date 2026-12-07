// F16 백업·복원: 일정·즐겨찾기·Vault·설정을 JSON 파일 하나로 내보내고 되돌린다. API 키와 텔레그램 토큰은 넣지 않는다.
import { get, update } from './storage.js';
import { normalizeUrl } from './utils.js';

const isText = (v) => typeof v === 'string';
const isTexts = (v) => Array.isArray(v) && v.every(isText);
const isDay = (v) => isText(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => isText(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isFlag = (v) => typeof v === 'boolean';
const oneOf = (...values) => (v) => values.includes(v);

// 내보낼 설정. 여기 없는 것(키·토큰·동기화 스위치)은 백업하지 않는다.
const SETTINGS = {
  callName: isText,
  city: isText,
  lastMode: oneOf('GOOGLE', 'AI'),
  openIn: oneOf('current', 'new'),
  blockedSites: isTexts,
  trustedSites: isTexts,
  autoRead: isFlag,
  voiceName: isText,
  rhythm: (v) => ['brief', 'plan', 'close'].every((name) => isTime(v?.[name])),
};

const LISTS = {
  schedules: (i) =>
    [i.id, i.title].every(isText) && isDay(i.date) && (i.time === null || isTime(i.time)) && isFlag(i.done),
  shortcuts: (s) => [s.id, s.name, s.url].every(isText) && Boolean(normalizeUrl(s.url)) && Number.isFinite(s.order),
  vault: (d) =>
    [d.file, d.title, d.type, d.created, d.summary, d.body].every(isText) &&
    isTexts(d.tags) &&
    (d.source === undefined || isText(d.source)),
};

export async function makeBackup() {
  const settings = await get('settings');
  const data = { app: 'visor', version: 1, created: new Date().toISOString() };
  for (const key of Object.keys(LISTS)) data[key] = await get(key);
  data.settings = Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, settings[key]]));
  return JSON.stringify(data, null, 2);
}

// 백업 파일의 글을 읽는다. 쓸 수 없는 파일이면 null.
export function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data?.app !== 'visor' || data.version !== 1) return null;
  const listsOk = Object.entries(LISTS).every(
    ([key, ok]) => Array.isArray(data[key]) && data[key].every((v) => v && typeof v === 'object' && ok(v)),
  );
  if (!listsOk) return null;
  const settings = Object.fromEntries(
    Object.entries(SETTINGS).filter(([key, ok]) => ok(data.settings?.[key])).map(([key]) => [key, data.settings[key]]),
  );
  return { schedules: data.schedules, shortcuts: data.shortcuts.slice(0, 12), vault: data.vault, settings };
}

// 지금 데이터를 백업 내용으로 바꾼다. 키와 토큰은 그대로 둔다.
export async function restoreBackup({ settings, ...lists }) {
  for (const [key, list] of Object.entries(lists)) await update(key, () => list);
  await update('settings', (s) => ({ ...s, ...settings }));
}
