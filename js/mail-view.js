// F27·F28 새 탭과 사이드 패널의 알림 카드. 서비스 워커(hud-alert.js)가 보낸 것을 보이는 화면에만 띄운다.
export function initMailCard() {
  const css = fetch(chrome.runtime.getURL('content/popup.css')).then((res) => res.text());
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'hud-card' && !document.hidden) css.then((text) => globalThis.VisorMailCard.show(text, message.card));
  });
}
