// PC→폰 보내기 화면 부분: HUD·미니 HUD의 [📤 폰으로](파일 고르기, 여러 개)와 SEND 드롭 칸, 카드·Vault 문서에 붙이는 [폰으로 보내기].
// 보내기와 카드는 send-phone.js. 고른 파일은 이 화면에서 바로 보낸다(서비스 워커로 넘기지 않는다).
import { loadUrl, nameFromUrl, sendFiles, sendLink, sendPageLink } from './send-phone.js';
import { viewedTab } from './sessions.js';
import { showCardHere } from './mail-view.js';
import { el } from './utils.js';

const show = (card) => showCardHere(card);

// getFiles: () => [{ blob, name } | { name, load }] (비동기도 된다)
export function sendPhoneButton(getFiles, { label = '📤 폰으로 보내기', className = 'search-more' } = {}) {
  const button = el('button', { type: 'button', className, textContent: label });
  button.addEventListener('click', async () => {
    button.disabled = true; // 두 번 보내지 않게
    try {
      const files = await getFiles();
      await sendFiles(files, show);
    } catch (e) {
      if (!e.kind) console.warn('폰으로 보내기:', e.name);
      await show({ key: 'send-phone:error', title: 'SEND TO PHONE', time: '', heading: '폰으로 보내지 못했어요', lines: [e.kind ? e.message : '다시 시도하세요.'], buttons: [], failed: true });
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

const isFileDrag = (e) => [...e.dataTransfer.types].some((t) => t === 'Files' || t === 'text/uri-list');

// 놓은 것 → 보낼 파일들. 웹페이지에서 끌어온 이미지·링크는 주소로 받아 오고, 받을 수 없으면 주소를 글로 보낸다.
async function dropped(dataTransfer) {
  const files = [...dataTransfer.files];
  if (files.length) return files.map((f) => ({ blob: f, name: f.name || 'file' }));
  const url = dataTransfer.getData('text/uri-list').split(/\r?\n/).find((l) => l && !l.startsWith('#')) ?? '';
  if (!/^(https?|data):/.test(url)) return [];
  try {
    const blob = await loadUrl(url);
    if (blob.type.startsWith('image/')) return [{ blob, name: nameFromUrl(url, blob.type, 'image') }];
  } catch {}
  if (/^https?:/.test(url)) await sendLink(url).then(() => show({ key: 'send-phone:link', title: 'SEND TO PHONE', time: '', heading: '링크', lines: [url], buttons: [], note: '폰으로 보냈어요.' }));
  return [];
}

// [🔗 폰으로]: 지금 보는 탭(미니 HUD는 그 웹페이지)의 제목과 주소를 보낸다. chrome://·file://은 안내만 한다.
function sendTabButton() {
  const b = el('button', { type: 'button', className: 'glow send-phone-button', textContent: '📤 링크', title: '지금 보는 페이지 링크를 폰(텔레그램)으로 보내기' });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const tab = await viewedTab();
      await sendPageLink({ title: tab?.title ?? '', url: tab?.url ?? '' }, show);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}

// [📤 폰으로]와 SEND 드롭 칸을 place 안에 넣는다.
// link: 미니 HUD면 [🔗 폰으로](지금 보는 탭의 제목·주소)도 둔다.
export function initSendPhone(place, { link = false } = {}) {
  if (!place) return;
  const input = el('input', { type: 'file', multiple: true, hidden: true });
  const button = el('button', { type: 'button', className: 'glow send-phone-button', textContent: '📤 폰으로', title: '파일을 골라 폰(텔레그램)으로 보내기' });
  const zone = el('div', { className: 'send-zone', textContent: '📤 SEND · 파일을 여기에 놓으면 폰으로', role: 'button', tabIndex: 0 });
  const pick = () => input.click();
  button.addEventListener('click', pick);
  zone.addEventListener('click', pick);
  zone.addEventListener('keydown', (e) => ['Enter', ' '].includes(e.key) && (e.preventDefault(), pick()));
  input.addEventListener('change', async () => {
    const files = [...input.files].map((f) => ({ blob: f, name: f.name }));
    input.value = '';
    if (files.length) await sendFiles(files, show);
  });
  // 다른 드롭(링크 요약·SUMMARY 칸)으로 넘어가지 않게 여기서 멈춘다.
  const over = (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    zone.classList.add('over');
    document.body.classList.remove('link-drag', 'text-drag');
  };
  zone.addEventListener('dragenter', over);
  zone.addEventListener('dragover', over);
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('over');
    document.body.classList.remove('link-drag', 'text-drag');
    try {
      const files = await dropped(e.dataTransfer);
      if (files.length) await sendFiles(files, show);
    } catch (err) {
      await show({ key: 'send-phone:error', title: 'SEND TO PHONE', time: '', heading: '폰으로 보내지 못했어요', lines: [err.kind ? err.message : '다시 시도하세요.'], buttons: [], failed: true });
    }
  });
  const linkButton = link ? [sendTabButton()] : [];
  place.append(el('div', { className: 'send-phone' }, ...linkButton, button, zone, input));
}
