// F13 키 동기화: 스위치를 켜면 Gemini·날씨·텔레그램 키만 chrome.storage.sync에도 저장한다. 서비스 워커에서만 쓴다.
// 화면은 늘 chrome.storage.local의 키를 읽고, 여기서 두 저장소를 맞춘다.
import { get, update, onChange } from './storage.js';

const ITEM = 'keys';

// 텔레그램은 연결이 끝난 봇만 나눈다. 연결하는 중인 토큰이 퍼지면 다른 PC가 /start를 가로챌 수 있다.
function pickKeys({ geminiKey, weatherKey, telegram: { token, bot, chatId, owner } }) {
  return { geminiKey, weatherKey, telegram: chatId ? { token, bot, chatId, owner } : null };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 다른 PC에서 온 값이므로 모양을 확인한다.
function readKeys(value) {
  if (!value || typeof value !== 'object') return null;
  const text = (v) => (typeof v === 'string' ? v : '');
  const t = value.telegram;
  const telegram = t?.token && t?.chatId
    ? { token: text(t.token), bot: text(t.bot), chatId: text(t.chatId), owner: text(t.owner) }
    : null;
  return { geminiKey: text(value.geminiKey), weatherKey: text(value.weatherKey), telegram };
}

const readSync = async () => readKeys((await chrome.storage.sync.get(ITEM))[ITEM]);

let lastPushed = null; // 내가 올린 값이 되돌아온 알림을 거르는 데 쓴다

async function push(keys) {
  lastPushed = keys;
  await chrome.storage.sync.set({ [ITEM]: keys });
}

// 이 PC의 키를 keys로 바꾼다.
function applyKeys(keys) {
  return update('settings', (s) => {
    if (!s.syncKeys || same(pickKeys(s), keys)) return s;
    const { geminiKey, weatherKey, telegram } = keys;
    const next = { ...s, geminiKey, weatherKey };
    if (same(pickKeys(s).telegram, telegram)) return next;
    const link = telegram ?? { token: '', bot: '', chatId: '', owner: '' };
    return { ...next, telegram: { ...s.telegram, ...link, error: '', lastUpdateId: 0, lastUpdateAt: 0 } };
  });
}

// 올려 둔 키가 있으면 그것을 쓰고, 없는 것만 이 PC의 키로 채운다.
async function join() {
  const mine = pickKeys(await get('settings'));
  const shared = await readSync();
  const keys = {
    geminiKey: shared?.geminiKey || mine.geminiKey,
    weatherKey: shared?.weatherKey || mine.weatherKey,
    telegram: shared?.telegram ?? mine.telegram,
  };
  const empty = !keys.geminiKey && !keys.weatherKey && !keys.telegram;
  if (!empty && !same(keys, shared)) await push(keys);
  await applyKeys(keys);
}

// 다른 PC에서 바뀐 키를 받는다. 올려 둔 키가 지워졌으면(스위치 끔) 이 PC의 키는 그대로 둔다.
async function pull() {
  const shared = await readSync();
  if (shared && !same(shared, lastPushed)) await applyKeys(shared);
}

async function onSettings(now, before) {
  if (now.syncKeys && !before.syncKeys) return join();
  if (!now.syncKeys && before.syncKeys) return chrome.storage.sync.remove(ITEM);
  if (!now.syncKeys || same(pickKeys(now), pickKeys(before))) return;
  const keys = pickKeys(now);
  if (!same(keys, await readSync())) await push(keys);
}

// 차례대로 하나씩 처리한다.
let queue = Promise.resolve();
function enqueue(task) {
  queue = queue.then(task).catch((e) => console.warn('키 동기화:', e.message));
}

// 최상위에서 바로 불러야 한다. 그래야 잠든 서비스 워커가 알림을 받고 깨어난다.
export function initKeySync() {
  onChange('settings', (now, before) => enqueue(() => onSettings(now, before)));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[ITEM]) enqueue(pull);
  });
  chrome.runtime.onStartup.addListener(() => enqueue(pull)); // 꺼져 있는 동안 바뀐 키
}
