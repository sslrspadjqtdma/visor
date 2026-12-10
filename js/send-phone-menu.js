// PC→폰 보내기 (서비스 워커): 이미지 오른쪽 클릭 "폰으로 보내기". 이미지를 받아 sendPhoto, 받을 수 없거나 실패하면 주소만 보낸다.
import { showCard } from './hud-alert.js';
import { loadUrl, nameFromUrl, sendFiles, sendLink, sendPageLink } from './send-phone.js';
import { timeKey } from './utils.js';

export const SEND_MENU = 'send-phone-image';

// 메뉴 만들기는 price-alert.js가 설치 때 removeAll 뒤에 함께 부른다(순서가 엇갈려 지워지지 않게).
const LINK_MENU = 'send-phone-link';
const PAGE_MENU = 'send-phone-page';

export function createSendMenu() {
  chrome.contextMenus.create({ id: SEND_MENU, title: '📤 폰으로 보내기', contexts: ['image'] });
  chrome.contextMenus.create({ id: LINK_MENU, title: '📤 링크 폰으로 보내기', contexts: ['link'] });
  chrome.contextMenus.create({ id: PAGE_MENU, title: '📤 이 페이지 폰으로 보내기', contexts: ['page'] });
}

const show = (card) => showCard(card, { id: card.key, title: card.title, message: [card.heading, card.note ?? '', ...card.lines].filter(Boolean).join('\n') });

async function sendImage(srcUrl) {
  let blob = null;
  try {
    blob = await loadUrl(srcUrl);
  } catch {}
  if (blob?.type.startsWith('image/') && (await sendFiles([{ blob, name: nameFromUrl(srcUrl, blob.type, 'image') }], show))) return;
  if (!/^https?:/.test(srcUrl)) return; // data: 그림인데 못 보냈으면 주소로 보낼 것도 없다(카드에 실패가 떠 있다)
  try {
    await sendLink(srcUrl);
    await show({ key: `send-phone:${crypto.randomUUID()}`, title: 'SEND TO PHONE', time: timeKey(), heading: '이미지 주소', lines: ['이미지를 받지 못해 주소만 보냈어요.'], buttons: [], note: '폰으로 보냈어요.' });
  } catch (e) {
    await show({ key: `send-phone:${crypto.randomUUID()}`, title: 'SEND TO PHONE', time: timeKey(), heading: '폰으로 보내지 못했어요', lines: [e.message], buttons: [], failed: true, sticky: true });
  }
}

export function initSendMenu() {
  chrome.contextMenus.onClicked.addListener(({ menuItemId, srcUrl, linkUrl, pageUrl }, tab) => {
    if (menuItemId === SEND_MENU && srcUrl) sendImage(srcUrl).catch((e) => console.warn('폰으로 보내기:', e.name));
    // 링크 글자는 메뉴가 알려 주지 않아 주소만 보낸다. chrome://·file://은 sendPageLink가 안내하고 멈춘다.
    if (menuItemId === LINK_MENU) sendPageLink({ title: '', url: linkUrl ?? '' }, show);
    if (menuItemId === PAGE_MENU) sendPageLink({ title: tab?.title ?? '', url: pageUrl ?? tab?.url ?? '' }, show);
  });
}
