// F27·F28·F30 새 탭과 사이드 패널의 알림 카드. 서비스 워커(hud-alert.js)가 보낸 것은 보이는 화면에만 띄운다.
const css = fetch(chrome.runtime.getURL('content/popup.css')).then((res) => res.text());

// 이 화면에 카드를 띄운다. place: { host, onClose }를 주면 그 안에 그린다.
export async function showCardHere(card, place) {
  globalThis.VisorMailCard.show(await css, card, place);
}

export function initMailCard() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'hud-card' && !document.hidden) showCardHere(message.card);
  });
}
