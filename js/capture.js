// F34 화면 캡처 (서비스 워커): 지금 보는 탭의 보이는 부분을 PNG로 찍어 다운로드 폴더의 VISOR/에 저장한다.
// 떠 있는 창은 찍히지 않게 잠깐 숨긴다. 사이드 패널은 탭 밖에 있어 찍히지 않는다.
const FOLDER = 'VISOR';
const CANT = '이 페이지는 캡처할 수 없어요.';
// F36 "방금 찍은 거 스캔"용으로 마지막 스샷을 크롬을 끌 때까지(storage.session) 두고, 10분 안에만 쓴다.
export const SCAN_KEY = 'lastCapture';
export const SCAN_KEEP_MS = 10 * 60 * 1000;
const SCAN_SIZE = 1600; // 긴 변. 한도와 보관 용량을 아끼려고 줄여 JPEG로 둔다

export const isOwnPage = (sender) => Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));
const fail = (message) => Object.assign(new Error(message), { kind: 'other' });

// 크롬이 찍게 해 주지 않는 페이지: chrome://, 다른 확장프로그램, 웹스토어
export function canCapture(url = '') {
  if (url.startsWith(chrome.runtime.getURL(''))) return true;
  if (!/^(https?|file):/.test(url)) return false;
  const { hostname, pathname } = new URL(url);
  return hostname !== 'chromewebstore.google.com' && !(hostname === 'chrome.google.com' && pathname.startsWith('/webstore'));
}

// VISOR/capture_20261209_143005.png (서울 시각). F40 PDF는 page_….pdf
export function fileName(prefix = 'capture', ext = 'png', now = new Date()) {
  const stamp = now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).replace(/\D/g, '');
  return `${FOLDER}/${prefix}_${stamp.slice(0, 8)}_${stamp.slice(8, 14)}.${ext}`;
}

// 떠 있는 창을 숨기거나 다시 보인다. 숨길 때는 화면에서 사라질 때까지 기다린다.
export const hideFloat = (tabId, hidden) =>
  chrome.scripting
    .executeScript({ target: { tabId, frameIds: [0] }, func: (on) => globalThis.VisorFloat?.hide?.(on), args: [hidden] })
    .catch(() => {});

// dHash: 9x8 흑백으로 줄여 옆 칸보다 밝으면 1. 64비트를 16진수 16자로. 같은 화면을 다시 스캔하면 AI 없이 저장 결과를 쓴다.
function dHash(bitmap) {
  const canvas = new OffscreenCanvas(9, 8);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, 9, 8);
  const { data } = context.getImageData(0, 0, 9, 8);
  const gray = (x, y) => {
    const i = (y * 9 + x) * 4;
    return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  };
  let hex = '';
  for (let y = 0; y < 8; y++) {
    for (let half = 0; half < 2; half++) {
      let nibble = 0;
      for (let k = 0; k < 4; k++) {
        const x = half * 4 + k;
        nibble = (nibble << 1) | (gray(x, y) > gray(x + 1, y) ? 1 : 0);
      }
      hex += nibble.toString(16);
    }
  }
  return hex;
}

// 스캔용으로 줄인 JPEG → { data(base64), mimeType, hash }
export async function toJpeg(image) {
  const bitmap = await createImageBitmap(await (await fetch(image)).blob());
  const hash = dHash(bitmap);
  const scale = Math.min(1, SCAN_SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { data: btoa(binary), mimeType: 'image/jpeg', hash };
}

// "방금 찍은 거 스캔"용 사본: { at, data, mimeType, hash, url, title, tabId }. 실패해도 캡처는 그대로 둔다.
export async function keepForScan(image, { url = '', title = '', id: tabId }) {
  try {
    await chrome.storage.session.set({ [SCAN_KEY]: { at: Date.now(), ...(await toJpeg(image)), url, title, tabId } });
  } catch (e) {
    console.warn('스캔용 캡처 보관:', e.message);
  }
}

// 지금 보이는 화면을 찍는다. 떠 있는 창이면 그 탭, 사이드 패널이면 그 창에서 보고 있는 탭. → { image(PNG data URL), tab }
async function shoot(windowId, sender) {
  if (!isOwnPage(sender)) throw fail('VISOR 화면에서만 캡처할 수 있어요.');
  const tab = sender.tab ?? (await chrome.tabs.query({ active: true, windowId }))[0];
  if (!tab || !canCapture(tab.url)) throw fail(CANT);
  const float = Boolean(sender.tab);
  try {
    if (float) await hideFloat(tab.id, true);
    return { image: await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }), tab };
  } catch (e) {
    console.warn('캡처:', e.message);
    throw fail(CANT);
  } finally {
    if (float) await hideFloat(tab.id, false);
  }
}

// F34 "스샷": 파일로 저장하고 스캔용 사본도 남긴다.
async function capture({ windowId }, sender) {
  const { image, tab } = await shoot(windowId, sender);
  await keepForScan(image, tab);
  const filename = fileName();
  const id = await chrome.downloads.download({ url: image, filename, conflictAction: 'uniquify', saveAs: false });
  return { id, filename };
}

// F36 스캔: 파일로 저장하지 않고 그림만 돌려준다. 새 탭 HUD는 자기 화면만 찍히므로 막는다. → { data, mimeType, hash, url, title, tabId }
async function scanShot({ windowId }, sender) {
  if (sender.tab?.url?.startsWith(chrome.runtime.getURL(''))) {
    throw fail('새 탭 화면은 스캔할 수 없어요. 웹페이지에서 미니 HUD를 열고 스캔해 주세요. 찍어 둔 스샷은 "방금 찍은 거 스캔"으로 볼 수 있어요.');
  }
  const { image, tab } = await shoot(windowId, sender);
  try {
    return { ...(await toJpeg(image)), url: tab.url ?? '', title: tab.title ?? '', tabId: tab.id };
  } catch (e) {
    console.warn('스캔용 변환:', e.message);
    throw fail('화면을 읽지 못했어요. 다시 시도해 주세요.');
  }
}

export const CAPTURE_HANDLERS = { capture, scanShot };
