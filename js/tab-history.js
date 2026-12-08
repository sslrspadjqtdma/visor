// F25 창마다 최근에 본 탭을 기억한다. 새 탭 HUD에서 "지금 탭 저장"을 하면 HUD를 열기 전에 보던 탭을 찾는 데 쓴다.
// 탭 번호만 남기고, 크롬을 끄면 지워진다(storage.session).
const KEY = 'tabHistory'; // { 창 번호: [탭 번호, 최근 순] }
const MAX = 20;

export async function recentTabs(windowId) {
  return (await chrome.storage.session.get(KEY))[KEY]?.[windowId] ?? [];
}

function change(edit) {
  return navigator.locks
    .request('visor:tabHistory', async () => {
      const all = (await chrome.storage.session.get(KEY))[KEY] ?? {};
      edit(all);
      await chrome.storage.session.set({ [KEY]: all });
    })
    .catch((e) => console.warn('최근 탭:', e.message));
}

function put(all, { windowId, tabId }) {
  all[windowId] = [tabId, ...(all[windowId] ?? []).filter((id) => id !== tabId)].slice(0, MAX);
}

// 서비스 워커에서 부른다.
export function initTabHistory() {
  chrome.tabs.onActivated.addListener((tab) => change((all) => put(all, tab)));
  chrome.windows.onRemoved.addListener((id) => change((all) => delete all[id]));
  // 확장프로그램을 막 켰으면 창마다 지금 보는 탭부터 적는다.
  chrome.tabs.query({ active: true }).then((tabs) =>
    change((all) => {
      for (const { id, windowId } of tabs) if (!all[windowId]) put(all, { windowId, tabId: id });
    }),
  );
}
