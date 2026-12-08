// F25 탭 세션: 지금 보는 탭을 이름 붙인 묶음에 모으고 새 창에서 다시 연다. (화면은 session-view.js)
import { get, update } from './storage.js';
import { recentTabs } from './tab-history.js';

const isWeb = (url) => /^https?:\/\//i.test(url ?? '');
const flat = (text) => text.toLowerCase().replace(/\s+/g, '');
const pad = (n) => String(n).padStart(2, '0');

export const sameName = (a, b) => flat(a) === flat(b);

// 12-08 13:40
export function timeLabel(at) {
  const d = new Date(at);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const visor = new Set(own.map((c) => c.tabId));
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

// 최근에 저장한 세션부터
export async function listSessions() {
  return (await get('sessions')).sort((a, b) => b.at - a.at);
}

// 같은 이름의 세션이 있으면 뒤에 더하고, 없으면 새로 만든다. 이미 있는 주소면 더하지 않는다.
// → { name, count: 탭 수, added }
export async function addToSession(wanted, tab) {
  let result;
  await update('sessions', (list) => {
    const old = list.find((s) => sameName(s.name, wanted));
    const { name, tabs } = old ?? { name: wanted, tabs: [] };
    const added = !tabs.some((t) => t.url === tab.url);
    result = { name, count: tabs.length + (added ? 1 : 0), added };
    return added ? [...list.filter((s) => s !== old), { name, at: Date.now(), tabs: [...tabs, tab] }] : list;
  });
  return result;
}

// 마지막 탭을 빼면 세션도 지운다.
export const removeTab = (name, url) =>
  update('sessions', (list) =>
    list.map((s) => (s.name === name ? { ...s, tabs: s.tabs.filter((t) => t.url !== url) } : s)).filter((s) => s.tabs.length),
  );

export const deleteSession = (name) => update('sessions', (list) => list.filter((s) => s.name !== name));

export async function openSession({ tabs }) {
  await chrome.windows.create({ url: tabs.map((t) => t.url).filter(isWeb), focused: true });
}
