// F9·F27·F28·F30 새 탭과 사이드 패널의 알림 카드. 서비스 워커(hud-alert.js)가 보낸 것은 보이는 화면에만 띄운다.
import { initAlertInbox, logAlert } from './alert-inbox.js';

const css = fetch(chrome.runtime.getURL('content/popup.css')).then((res) => res.text());

// 이 화면에 카드를 띄운다. place: { host, onClose }를 주면 그 안에 그린다.
// 화면 위 스택에 띄우는 카드는 알림함에도 남긴다. 서비스 워커가 보낸 카드는 거기서 이미 남겼다(log: false).
export async function showCardHere(card, place, { log = true } = {}) {
  if (log && !place?.host) logAlert(card).catch((e) => console.warn('알림함:', e.message));
  globalThis.VisorMailCard.show(await css, card, place);
}

// 크롬이 꺼져 있는 동안 놓친 일정 (F9)
async function showMissed() {
  const res = await chrome.runtime.sendMessage({ type: 'missedSchedules' }).catch(() => null);
  if (res?.data) showCardHere(res.data);
}

// [알림] 버튼: before 앞에 넣는다. 다시 열면 이 화면의 스택에 띄운다.
export function initAlerts(before, parts) {
  return initAlertInbox(before, (card) => showCardHere(card, undefined, { log: false }), parts);
}

export function initMailCard() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'hud-card' && !document.hidden) showCardHere(message.card, undefined, { log: false });
  });
  if (!document.hidden) showMissed();
}
