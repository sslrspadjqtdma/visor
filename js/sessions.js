// F25 탭 세션: 지금 보는 탭을 찾고, 세션을 새 창에서 다시 연다. 저장은 session-folder.js가 한다. (화면은 session-view.js)
import { addTabs, listSessions } from './session-folder.js';
import { get, update } from './storage.js';
import { dateKey, timeKey } from './utils.js';
import { recentTabs } from './tab-history.js';

export { addTabs, deleteSession, listSessions, onSessionsChange, removeTab, renameSession, sameName } from './session-folder.js';

const isWeb = (url) => /^https?:\/\//i.test(url ?? '');

// 12-08 13:40
export function timeLabel(at) {
  const d = new Date(at);
  return `${dateKey(d).slice(5)} ${timeKey(d)}`;
}

// 명령을 입력한 창에서 지금 보는 탭. VISOR 화면(새 탭 HUD·설정)을 보고 있으면 그 전에 보던 탭.
// 웹페이지가 아니면 null.
export async function viewedTab() {
  const { id: windowId } = await chrome.windows.getCurrent();
  const [own, [active], recent] = await Promise.all([
    chrome.runtime.getContexts({ contextTypes: ['TAB'] }),
    chrome.tabs.query({ active: true, windowId }),
    recentTabs(windowId),
  ]);
  // 웹페이지 위에 떠 있는 VISOR 창(iframe)은 그 페이지를 보는 것이므로 뺀다.
  const visor = new Set(own.filter((c) => c.frameId === 0).map((c) => c.tabId));
  for (const id of [active?.id, ...recent]) {
    if (id === undefined || visor.has(id)) continue;
    const tab = await chrome.tabs.get(id).catch(() => null); // 닫은 탭
    if (tab?.windowId !== windowId) continue;
    // 주소를 읽을 수 없는 chrome:// 페이지면 저장하지 않는다. 더 전에 본 탭으로 넘어가지 않는다.
    return isWeb(tab.url) ? tab : null;
  }
  return null;
}

// 세션에 저장할 제목과 주소
export async function currentTab() {
  const tab = await viewedTab();
  return tab && { title: tab.title || tab.url, url: tab.url };
}

// ── 탭 그룹 ──

const COLORS = ['blue', 'green', 'purple', 'orange', 'cyan', 'pink', 'yellow', 'red'];

// 처음 열 때 덜 쓴 색을 골라 기억한다. 지운 세션의 색은 버린다.
async function colorOf(id) {
  const saved = (await get('sessionColors'))[id];
  if (saved) return saved;
  const ids = new Set((await listSessions()).map((s) => s.id));
  const next = await update('sessionColors', (colors) => {
    const kept = Object.fromEntries(Object.entries(colors).filter(([key]) => ids.has(key)));
    const uses = (color) => Object.values(kept).filter((c) => c === color).length;
    return { ...kept, [id]: kept[id] ?? COLORS.toSorted((a, b) => uses(a) - uses(b))[0] };
  });
  return next[id];
}

// 새 창에서 열고 세션 이름의 탭 그룹으로 묶는다. 빈 세션이면 열지 않는다.
export async function openSession({ id, name, tabs }) {
  const url = tabs.map((t) => t.url).filter(isWeb);
  if (!url.length) return;
  const { id: windowId } = await chrome.windows.create({ url, focused: true });
  try {
    const tabIds = (await chrome.tabs.query({ windowId })).map((t) => t.id);
    const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
    await chrome.tabGroups.update(groupId, { title: name, color: await colorOf(id) });
  } catch (e) {
    console.warn('탭 그룹:', e.message); // 탭은 열렸으므로 그대로 둔다
  }
}

// 열려 있는 탭 그룹 [{ name, color, tabs: [{ title, url }] }]. 지금 창의 그룹부터. 시크릿 창은 뺀다.
export async function listGroups() {
  const [groups, { id: here }] = await Promise.all([chrome.tabGroups.query({}), chrome.windows.getCurrent()]);
  const read = async ({ id, title, color, windowId }) => {
    const tabs = (await chrome.tabs.query({ windowId })).filter((t) => t.groupId === id && !t.incognito && isWeb(t.url));
    return { name: title?.replace(/\s+/g, ' ').trim() ?? '', color, windowId, tabs: tabs.map((t) => ({ title: t.title || t.url, url: t.url })) };
  };
  const found = (await Promise.all(groups.map(read))).filter((g) => g.tabs.length);
  return found
    .sort((a, b) => (b.windowId === here) - (a.windowId === here))
    .map((g) => ({ ...g, name: g.name || `그룹 ${timeLabel(Date.now())}` }));
}

// 그룹의 탭을 같은 이름의 세션에 담고 색도 기억한다. → { name, count, added }
export async function saveGroup({ name, color, tabs }) {
  const result = await addTabs(name, tabs);
  await update('sessionColors', (colors) => ({ ...colors, [result.id]: color }));
  return result;
}
