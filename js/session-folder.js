// F25 세션 저장소: 크롬 북마크의 'VISOR 세션' 폴더만 읽고 고친다. 폴더는 ID로 찾으므로 이름이나 위치가 바뀌어도 된다.
// 그 아래 폴더 하나가 세션 하나다. 화면을 쓰지 않아 서비스 워커도 쓴다.
import { get, update } from './storage.js';

const FOLDER = 'VISOR 세션';
const USABLE = [FOLDER, 'VISOR']; // 이미 있으면 그대로 쓰는 폴더 이름. 둘 다 있으면 앞의 것
const LOOSE = '미분류'; // 'VISOR 세션'에 바로 넣은 북마크를 모아 보여 주는 이름
const SETTLE_MS = 100;

const api = chrome.bookmarks;
const isWeb = (url) => /^https?:\/\//i.test(url ?? '');
const flat = (text) => text.toLowerCase().replace(/\s+/g, '');
const nodeOf = (id) => api.get(id).then(([node]) => node, () => null); // 지운 북마크면 null

export const sameName = (a, b) => flat(a) === flat(b);

// 여러 화면이 함께 고쳐도 폴더나 세션이 두 개 생기지 않게 한 번에 하나씩 한다.
const locked = (run) => navigator.locks.request('visor:session-bookmarks', run);

// ── 폴더 찾기 ──

// 같은 페이지를 두 번 담지 않게 주소를 정리한다: 추적 매개변수와 끝의 #, / 를 뺀다. #뒤의 글은 화면을 정하는 사이트가 있어 남긴다.
const TRACKING = /^(?:utm_\w+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|igshid|mc_cid|mc_eid|yclid|n_media|n_query|n_rank|n_ad_group|n_ad|n_keyword_id|n_keyword|n_campaign_type|NaPm)$/i;

export function cleanUrl(href) {
  if (!URL.canParse(href)) return href;
  const url = new URL(href);
  const extra = [...url.searchParams.keys()].filter((key) => TRACKING.test(key));
  for (const key of extra) url.searchParams.delete(key);
  if (!url.hash) url.hash = '';
  if (!url.search && !url.hash) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}

// '기타 북마크'. 로그인한 크롬에는 둘(동기화용·이 PC용)일 수 있어 동기화되는 것을 앞에 둔다.
async function otherFolders() {
  const [root] = await api.getTree();
  const found = root.children.filter((n) => n.folderType === 'other' || (!n.folderType && n.id === '2'));
  return found.sort((a, b) => Boolean(b.syncing) - Boolean(a.syncing));
}

// 기억한 ID의 폴더. 없으면(다른 PC에서 동기화됐거나 지웠을 때) 기타 북마크에서 이름으로 찾아 기억한다. 그래도 없으면 ''.
async function findFolder() {
  const saved = await get('sessionFolder');
  const node = saved && (await nodeOf(saved));
  if (node && !node.url) return saved;
  const folders = (await otherFolders()).flatMap((other) => other.children ?? []).filter((n) => !n.url);
  const same = USABLE.map((name) => folders.find((n) => n.title.trim() === name)).find(Boolean);
  if (same) await update('sessionFolder', () => same.id);
  return same?.id ?? '';
}

async function makeFolder() {
  const [other] = await otherFolders();
  const { id } = await api.create({ parentId: other.id, title: FOLDER });
  await update('sessionFolder', () => id);
  return id;
}

// ── 읽기 ──

// 하위 폴더의 북마크까지 순서대로 펼친다.
const bookmarksIn = (node) => (node.children ?? []).flatMap((n) => (n.children ? bookmarksIn(n) : n.url ? [n] : []));

function toSession(node, name, bookmarks) {
  const tabs = bookmarks.filter((b) => isWeb(b.url)).map(({ id, title, url }) => ({ id, title: title || url, url }));
  return { id: node.id, name, at: Math.max(node.dateAdded ?? 0, ...bookmarks.map((b) => b.dateAdded ?? 0)), tabs };
}

async function read(folder) {
  const [root] = folder ? await api.getSubTree(folder).catch(() => []) : [];
  if (!root) return [];
  const sessions = root.children.filter((n) => !n.url).map((n) => toSession(n, n.title.trim() || '이름 없음', bookmarksIn(n)));
  const direct = root.children.filter((n) => isWeb(n.url));
  // 폴더를 처음 만든 때가 아니라 북마크를 넣은 때를 쓴다.
  return direct.length ? [...sessions, toSession({ id: root.id }, LOOSE, direct)] : sessions;
}

// [{ id: 폴더 ID, name, at: 마지막 저장 시각(ms), tabs: [{ id: 북마크 ID, title, url }] }] 최근에 저장한 세션부터
export async function listSessions() {
  return (await read(await findFolder())).sort((a, b) => b.at - a.at);
}

// 북마크 관리자나 별표에서 고쳐도 부른다. 'VISOR 세션' 폴더의 내용이 그대로면 부르지 않는다.
export function onSessionsChange(callback) {
  let timer;
  let last = null;
  const snapshot = async () => JSON.stringify(await listSessions());
  snapshot().then((now) => (last ??= now), console.error);
  const check = async () => {
    const now = await snapshot();
    if (now === last) return;
    last = now;
    callback();
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => check().catch(console.error), SETTLE_MS); // 여러 개를 한꺼번에 옮기면 한 번만 부른다
  };
  for (const event of ['onCreated', 'onChanged', 'onMoved', 'onRemoved', 'onChildrenReordered', 'onImportEnded']) api[event].addListener(soon);
}

// ── 고치기 ──

async function add(wanted, tabs, pickedId) {
  const folder = (await findFolder()) || (await makeFolder());
  const sessions = await read(folder);
  const old = sessions.find((s) => s.id === pickedId) ?? sessions.find((s) => sameName(s.name, wanted));
  const { id, name } = old ?? { id: (await api.create({ parentId: folder, title: wanted })).id, name: wanted };
  const urls = new Set(old?.tabs.map((t) => cleanUrl(t.url)));
  const before = urls.size;
  for (const { title, url: raw } of tabs) {
    const url = cleanUrl(raw);
    if (!isWeb(url) || urls.has(url)) continue;
    await api.create({ parentId: id, title, url });
    urls.add(url);
  }
  return { id, name, count: (old?.tabs.length ?? 0) + urls.size - before, added: urls.size > before };
}

// 같은 이름의 세션이 있으면 뒤에 더하고, 없으면 새로 만든다. 이미 있는 주소면 더하지 않는다.
// 'VISOR 세션' 폴더가 없으면 새로 만든다. → { id, name, count: 탭 수, added }
// 목록에서 고른 세션이면 pickedId(폴더 ID)로 찾는다. 이름이 같은 세션이 여럿일 수 있다.
export const addTabs = (wanted, tabs, pickedId) => locked(() => add(wanted, tabs, pickedId));

// 'VISOR 세션' 폴더 안에 있는 것인지. 그사이 밖으로 옮긴 북마크는 건드리지 않는다.
async function isInside(id, folder) {
  for (let node = await nodeOf(id); node?.parentId; node = await nodeOf(node.parentId)) {
    if (node.parentId === folder) return true;
  }
  return false;
}

// 마지막 탭을 빼면 세션도 지운다.
export const removeTab = (session, tab) =>
  locked(async () => {
    const folder = await findFolder();
    if (!folder || !(await isInside(tab.id, folder))) return;
    await api.remove(tab.id);
    if (session.id === folder || !(await isInside(session.id, folder))) return;
    const [node] = await api.getSubTree(session.id);
    if (!bookmarksIn(node).length) await api.removeTree(session.id);
  });

// '미분류'는 폴더를 남기고 거기 바로 든 북마크만 지운다.
export const deleteSession = ({ id }) =>
  locked(async () => {
    const folder = await findFolder();
    if (!folder) return;
    if (id !== folder) {
      if (await isInside(id, folder)) await api.removeTree(id);
      return;
    }
    for (const node of await api.getChildren(folder)) if (isWeb(node.url)) await api.remove(node.id);
  });

// 바꾼 세션의 ID를 돌려준다. 다른 세션이 쓰는 이름이거나 그사이 지운 세션이면 ''.
// '미분류'의 이름을 바꾸면 그 이름의 폴더를 만들어 옮긴다.
export const renameSession = ({ id }, next) =>
  locked(async () => {
    const folder = await findFolder();
    const sessions = await read(folder);
    const session = sessions.find((s) => s.id === id);
    if (!session || sessions.some((s) => s.id !== id && sameName(s.name, next))) return '';
    if (id !== folder) {
      await api.update(id, { title: next });
      return id;
    }
    const made = await api.create({ parentId: folder, title: next });
    for (const tab of session.tabs) await api.move(tab.id, { parentId: made.id });
    return made.id;
  });

// 백업이나 예전 저장소의 세션을 북마크로 만든다. 최근 세션이 앞에 오도록 오래된 것부터 넣는다.
export async function importSessions(sessions) {
  const groups = sessions.toSorted((a, b) => a.at - b.at).filter((s) => s.tabs.length);
  for (const { name, tabs } of groups) await addTabs(name, tabs);
}

// 예전에 chrome.storage에 저장한 세션을 처음 한 번만 옮긴다. 중간에 끊겨도 같은 주소는 건너뛰므로 다시 하면 된다.
// 예전 것은 지우지 않고 남겨 둔다.
export function moveOldSessions() {
  return navigator.locks.request('visor:session-move', async () => {
    await findFolder(); // 다른 PC에서 동기화된 폴더를 기억해 둔다
    if (await get('sessionsMoved')) return;
    await importSessions(await get('sessions'));
    await update('sessionsMoved', () => true);
  });
}
