// F38 QR: "QR"·"큐알"이 들어가면 라우터·Gemini 없이 지금 탭 주소를 QR 코드로 카드에 보여 준다.
// 그리기는 lib/qrcode.js(qrcode-generator, MIT). 외부 QR 서버는 쓰지 않는다.
import { viewedTab } from './sessions.js';
import { el } from './utils.js';
import { loadUrl } from './send-phone.js';
import { sendPhoneButton } from './send-phone-ui.js';

export const isQr = (text) => /qr|큐알/i.test(text);

const CELL = 6; // 한 칸 픽셀
const MARGIN = 4; // 둘레 여백(칸). 표준 조용한 영역

let loading = null;
// lib/qrcode.js는 모듈이 아니라서 쓸 때 한 번만 <script>로 불러온다.
function loadLib() {
  loading ??= new Promise((resolve, reject) => {
    const script = el('script', { src: chrome.runtime.getURL('lib/qrcode.js') });
    script.onload = () => resolve(globalThis.qrcode);
    script.onerror = () => {
      loading = null;
      reject(Object.assign(new Error('QR 라이브러리를 불러오지 못했어요.'), { kind: 'other' }));
    };
    document.head.append(script);
  });
  return loading;
}

// 흰 바탕 검은 칸 PNG data URL
async function drawQr(text) {
  const qrcode = await loadLib();
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8']; // 한글 주소도 깨지지 않게
  const qr = qrcode(0, 'M'); // 0: 주소 길이에 맞춰 크기 자동
  qr.addData(text, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + MARGIN * 2) * CELL;
  const canvas = el('canvas', { width: size, height: size });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + MARGIN) * CELL, (r + MARGIN) * CELL, CELL, CELL);
    }
  }
  return canvas.toDataURL('image/png');
}

// 파일 이름: visor-qr-사이트.png
function fileName(url) {
  const host = new URL(url).hostname.replace(/^www\./, '').replace(/[^\w.-]/g, '_');
  return `visor-qr-${host || 'page'}.png`;
}

// → 카드 결과 { title, message, speech }. chrome:// 같은 웹페이지가 아닌 탭은 만들지 않는다.
export async function makeQr() {
  const tab = await viewedTab();
  if (!tab) return { message: '이 페이지 주소는 QR로 만들 수 없어요.', error: true };
  let png;
  try {
    png = await drawQr(tab.url);
  } catch (e) {
    if (e.kind) throw e;
    // 너무 긴 주소(QR 최대 용량 초과)
    return { message: '주소가 너무 길어 QR로 만들 수 없어요.', error: true };
  }
  const title = tab.title || tab.url;
  const save = el('button', {
    type: 'button',
    className: 'search-more',
    textContent: 'PNG 저장',
    onclick: () => el('a', { href: png, download: fileName(tab.url) }).click(),
  });
  const message = el(
    'div',
    { className: 'qr-card' },
    el('img', { className: 'qr-image', src: png, alt: `${title} 주소 QR 코드` }),
    el('div', { className: 'qr-title', textContent: title }),
    el('div', { className: 'answer-source hint qr-url', textContent: tab.url }),
    el('div', { className: 'answer-source' }, save, sendPhoneButton(async () => [{ blob: await loadUrl(png), name: fileName(tab.url) }])),
  );
  message.dataset.summary = tab.url; // Vault 피드에는 주소만
  return { title: `QR: ${title}`, message, speech: '지금 탭 주소를 QR 코드로 만들었어요.' };
}
