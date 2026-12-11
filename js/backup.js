// F16 백업·복원: 일정·즐겨찾기·Vault·가격 기록·설정을 JSON 파일 하나로 내보내고 되돌린다. API 키와 텔레그램 토큰은 넣지 않는다.
import { get, updateAll } from './storage.js';
import { importSessions, listSessions } from './session-folder.js';
import { TYPES } from './feeds.js';
import { isCategory } from './categories.js';
import { isShops } from './shops.js';
import { normalizeUrl, seoulIso } from './utils.js';

const isText = (v) => typeof v === 'string';
const isTexts = (v) => Array.isArray(v) && v.every(isText);
const isDay = (v) => isText(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => isText(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isFlag = (v) => typeof v === 'boolean';
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isBetween = (min, max) => (v) => Number.isFinite(v) && v >= min && v <= max;
const oneOf = (...values) => (v) => values.includes(v);

// 예전 백업에는 종류(type) 대신 분야(category)가 있다. 읽을 때 storage.js가 바꾼다.
const isFeedType = ({ type, category }) =>
  type === undefined ? ['video', 'dev', 'news', 'public'].includes(category) : Object.hasOwn(TYPES, type);

// 내보낼 설정. 여기 없는 것(키·토큰·동기화 스위치)은 백업하지 않는다.
const SETTINGS = {
  callName: isText,
  feeds: (v) =>
    Array.isArray(v) &&
    v.every((f) => isText(f?.name) && isFeedType(f) && isText(f.url) && normalizeUrl(f.url)),
  callLimit: isCount,
  callWarn: isCount,
  videoMinutes: isCount,
  city: isText,
  lastMode: oneOf('GOOGLE', 'AI'),
  openIn: oneOf('current', 'new'),
  googleApps: (v) => v === null || (Array.isArray(v) && v.every((a) => [a?.id, a?.name, a?.url].every(isText) && Boolean(normalizeUrl(a.url)))),
  accountName: isText,
  blockedSites: isTexts,
  quickOffSites: isTexts,
  trustedSites: isTexts,
  words: (v) => Array.isArray(v) && v.every((w) => w && [w.word, w.meaning, w.pos, w.source].every(isText) && isDay(w.saved)),
  shops: isShops,
  autoRead: isFlag,
  voiceName: isText,
  speechRate: isBetween(0.7, 1.5),
  speechPitch: isBetween(0.5, 1.5),
  speechWords: (v) => Array.isArray(v) && v.every((w) => isText(w?.word) && w.word && isText(w.say)),
  scheduleAlert: (v) => isFlag(v?.enabled) && isFlag(v.speak) && [0, 5, 10, 30].includes(v.minutes),
  rhythm: (v) => ['brief', 'plan', 'close'].every((name) => isTime(v?.[name])) && (v.weekly === undefined || isTime(v.weekly)),
};

const LISTS = {
  schedules: (i) =>
    [i.id, i.title].every(isText) && isDay(i.date) && (i.time === null || isTime(i.time)) && isFlag(i.done),
  shortcuts: (s) => [s.id, s.name, s.url].every(isText) && Boolean(normalizeUrl(s.url)) && Number.isFinite(s.order),
  vault: (d) =>
    [d.file, d.title, d.type, d.created, d.summary, d.body].every(isText) &&
    isTexts(d.tags) &&
    (d.source === undefined || isText(d.source)),
  sessions: (s) =>
    isText(s.name) &&
    Number.isFinite(s.at) &&
    Array.isArray(s.tabs) &&
    s.tabs.every((t) => isText(t?.title) && isText(t.url) && /^https?:/i.test(t.url)),
  prices: (p) =>
    [p.url, p.name, p.query, p.currency].every(isText) &&
    /^https?:/i.test(p.url) &&
    [p.price, p.at].every(Number.isFinite) &&
    (p.last === null || [p.last?.price, p.last?.at].every(Number.isFinite)) &&
    (!p.category || isCategory(p.category)) &&
    [p.brand, p.model].every((v) => v === undefined || isText(v)) &&
    (p.member === undefined || Number.isFinite(p.member)) &&
    (!p.unit || (Number.isFinite(p.unit.price) && isText(p.unit.per))) &&
    isFlag(p.watch),
  priceCategories: (c) => isText(c.url) && /^https?:/i.test(c.url) && isCategory(c.category),
  priceQueries: (q) => isText(q.url) && /^https?:/i.test(q.url) && isText(q.query) && isCategory(q.category),
};

// 나중에 생겨 옛 백업에는 없는 목록. 없으면 지금 것을 그대로 둔다.
const OPTIONAL = ['sessions', 'prices', 'priceCategories', 'priceQueries'];
const MAX_PRICES = 200;

// 북마크 ID는 이 PC에서만 쓰이므로 뺀다.
const sessionList = async () =>
  (await listSessions()).map(({ name, at, tabs }) => ({ name, at, tabs: tabs.map(({ title, url }) => ({ title, url })) }));

export async function makeBackup() {
  const settings = await get('settings');
  const data = { app: 'visor', version: 1, created: seoulIso() };
  for (const key of Object.keys(LISTS)) data[key] = key === 'sessions' ? await sessionList() : await get(key);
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
    ([key, ok]) =>
      (OPTIONAL.includes(key) && data[key] === undefined) ||
      (Array.isArray(data[key]) && data[key].every((v) => v && typeof v === 'object' && ok(v))),
  );
  if (!listsOk) return null;
  const settings = Object.fromEntries(
    Object.entries(SETTINGS).filter(([key, ok]) => ok(data.settings?.[key])).map(([key]) => [key, data.settings[key]]),
  );
  return { schedules: data.schedules, shortcuts: data.shortcuts.slice(0, 12), vault: data.vault, ...(data.sessions && { sessions: data.sessions }), ...(data.prices && { prices: data.prices.slice(0, MAX_PRICES) }), ...(data.priceCategories && { priceCategories: data.priceCategories.slice(0, MAX_PRICES) }), ...(data.priceQueries && { priceQueries: data.priceQueries.slice(0, MAX_PRICES) }), settings };
}

// 지금 데이터를 백업 내용으로 한 번에 바꾼다. 실패하면 기존 데이터가 그대로 남는다. 키와 토큰은 그대로 둔다.
// 세션은 북마크에 있으므로 바꾸지 않고 없는 것만 더한다.
export async function restoreBackup({ settings, sessions = [], ...lists }) {
  await importSessions(sessions);
  const changes = Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, () => list]));
  await updateAll({ ...changes, settings: (s) => ({ ...s, ...settings }) });
}
