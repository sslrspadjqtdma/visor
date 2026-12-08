// F27 새 탭과 사이드 패널의 새 메일 카드. 서비스 워커(mail-alert.js)가 보낸 것을 보이는 화면에만 띄운다.
export function initMailCard() {
  const css = fetch(chrome.runtime.getURL('content/popup.css')).then((res) => res.text());
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'mail-card' && !document.hidden) css.then((text) => globalThis.VisorMailCard.show(text, message.mail));
  });
}
