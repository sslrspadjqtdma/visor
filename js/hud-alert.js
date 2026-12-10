// HUD 알림 카드 띄우기 (서비스 워커): 일정(F9)·새 메일(F27)·다운로드(F28)·가격 비교(F30)가 함께 쓴다.
// card: { key: 같은 것은 1장만, title, time, heading, lines, buttons: [{ label, type, data, keep: 눌러도 닫지 않음 }], select, note, seen, input, failed, sticky, noClose }. 모양은 content/mail-card.js에 있다.

import { timeKey } from './utils.js';
import { logAlert } from './alert-inbox.js';

export const clock = () => timeKey();

// 방해 금지 시간인지. 22:00~07:00처럼 자정을 넘길 수 있다.
export function isQuiet({ quietFrom, quietTo }, time) {
  if (!quietFrom || !quietTo || quietFrom === quietTo) return false;
  return quietFrom < quietTo ? time >= quietFrom && time < quietTo : time >= quietFrom || time < quietTo;
}

export async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

// 크롬 창을 쓰고 있는지. 창이 없으면 false.
const isFocused = () => chrome.windows.getLastFocused().then((w) => w.focused, () => false);

// 보고 있는 웹페이지에 카드를 띄운다. 넣을 수 없는 페이지면 오류를 던진다.
export async function showOnTab(tabId, card) {
  const target = { tabId, frameIds: [0] };
  const inject = (details) => chrome.scripting.executeScript({ target, injectImmediately: true, ...details });
  const [{ result: ready }] = await inject({ func: () => Boolean(globalThis.VisorPopup) });
  if (!ready) throw new Error('VISOR가 없는 탭');
  const css = await (await fetch(chrome.runtime.getURL('content/popup.css'))).text();
  await inject({ files: ['content/mail-card.js'] });
  await inject({ func: (text, data) => globalThis.VisorMailCard.show(text, data), args: [css, card] });
}

async function isVisorTab(tabId) {
  const tabs = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [chrome.runtime.getURL('newtab.html')] });
  return tabs.some((t) => t.tabId === tabId);
}

// 보고 있는 탭·새 탭·사이드 패널에 카드를 띄운다. 탭에 띄울 수 없거나 다른 프로그램을 쓰는 중이면 notice를 크롬 알림으로도 보여 준다.
export async function showCard(card, { id, ...notice }) {
  const notify = () =>
    chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('assets/icons/visor-128.png'), ...notice });
  logAlert(card).catch((e) => console.warn('알림함:', e.message)); // HUD·미니 HUD의 [알림]
  const tab = await activeTab();
  chrome.runtime.sendMessage({ type: 'hud-card', card }).catch(() => {}); // 새 탭과 사이드 패널. 없으면 받는 곳이 없다
  const shown = tab && ((await isVisorTab(tab.id)) || (await showOnTab(tab.id, card).then(() => true, () => false)));
  if (!shown || !(await isFocused())) await notify();
}
