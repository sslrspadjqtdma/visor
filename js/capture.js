// F34 화면 캡처 (서비스 워커): 지금 보는 탭의 보이는 부분을 PNG로 찍어 다운로드 폴더의 VISOR/에 저장한다.
// 떠 있는 창은 찍히지 않게 잠깐 숨긴다. 사이드 패널은 탭 밖에 있어 찍히지 않는다.
const FOLDER = 'VISOR';
const CANT = '이 페이지는 캡처할 수 없어요.';

const isOwnPage = (sender) => Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));
const fail = (message) => Object.assign(new Error(message), { kind: 'other' });

// 크롬이 찍게 해 주지 않는 페이지: chrome://, 다른 확장프로그램, 웹스토어
function canCapture(url = '') {
  if (url.startsWith(chrome.runtime.getURL(''))) return true;
  if (!/^(https?|file):/.test(url)) return false;
  const { hostname, pathname } = new URL(url);
  return hostname !== 'chromewebstore.google.com' && !(hostname === 'chrome.google.com' && pathname.startsWith('/webstore'));
}

// capture_20261209_143005.png (서울 시각)
function fileName(now = new Date()) {
  const stamp = now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).replace(/\D/g, '');
  return `${FOLDER}/capture_${stamp.slice(0, 8)}_${stamp.slice(8, 14)}.png`;
}

// 떠 있는 창을 숨기거나 다시 보인다. 숨길 때는 화면에서 사라질 때까지 기다린다.
const hideFloat = (tabId, hidden) =>
  chrome.scripting
    .executeScript({ target: { tabId, frameIds: [0] }, func: (on) => globalThis.VisorFloat?.hide?.(on), args: [hidden] })
    .catch(() => {});

async function capture({ windowId }, sender) {
  if (!isOwnPage(sender)) throw fail('VISOR 화면에서만 캡처할 수 있어요.');
  // 떠 있는 창이면 그 탭, 사이드 패널이면 그 창에서 보고 있는 탭
  const tab = sender.tab ?? (await chrome.tabs.query({ active: true, windowId }))[0];
  if (!tab || !canCapture(tab.url)) throw fail(CANT);
  const float = Boolean(sender.tab);
  let image;
  try {
    if (float) await hideFloat(tab.id, true);
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    console.warn('캡처:', e.message);
    throw fail(CANT);
  } finally {
    if (float) await hideFloat(tab.id, false);
  }
  const filename = fileName();
  const id = await chrome.downloads.download({ url: image, filename, conflictAction: 'uniquify', saveAs: false });
  return { id, filename };
}

export const CAPTURE_HANDLERS = { capture };
