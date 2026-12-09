// F25 탭 세션: 지금 보는 탭을 찾고, 세션을 새 창에서 다시 연다. 저장은 session-folder.js가 한다. (화면은 session-view.js)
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

export async function openSession({ tabs }) {
  const url = tabs.map((t) => t.url).filter(isWeb);
  if (url.length) await chrome.windows.create({ url, focused: true }); // 빈 세션이면 열지 않는다
}
