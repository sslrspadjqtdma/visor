// F15 ② 링크를 HUD에 놓기 → 본문 추출 → 요약 팝업. F31: 유튜브 영상이면 영상 요약. 팝업·TTS·저장은 content/popup.js가 맡는다.
import { normalizeUrl } from './utils.js';
import { summarizeVideo, videoId } from './youtube.js';

const MAX_TEXT = 15000;
const MIN_TEXT = 100; // 이보다 짧으면 본문을 못 찾은 것으로 본다
const TIMEOUT_MS = 15000;
const NO_BODY = '본문을 가져오지 못했어요. 페이지를 열고 글을 드래그해 주세요.';

// newtab.html에서 먼저 불러온 일반 스크립트
const { VisorGuard: guard, VisorPopup: ui, Readability } = globalThis;

const pageError = (kind) => Object.assign(new Error(NO_BODY), { kind });

function aiBanError(reason) {
  guard.log(reason);
  return Object.assign(new Error(guard.MESSAGE), { kind: 'other' });
}

// 국내 사이트에는 EUC-KR 페이지가 남아 있어 글자 인코딩을 직접 찾는다.
function decode(buffer, contentType) {
  const head = new TextDecoder('latin1').decode(buffer.slice(0, 4096));
  const charset =
    contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?\s*([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer); // 모르는 인코딩
  }
}

// 로그인 정보(쿠키)는 보내지 않는다. 개인 페이지의 내용이 Gemini로 나가지 않게 하기 위해서다.
async function download(url, signal) {
  const controller = new AbortController();
  try {
    const res = await fetch(url, {
      credentials: 'omit',
      signal: AbortSignal.any([controller.signal, signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/text\/html|application\/xhtml\+xml/i.test(type)) {
      controller.abort(); // PDF·영상 등은 내려받지 않는다
      throw pageError(res.status >= 500 ? 'retry' : 'other');
    }
    return { html: decode(await res.arrayBuffer(), type), finalUrl: res.url };
  } catch (e) {
    throw e.kind ? e : pageError('retry'); // 연결 실패·시간 초과
  }
}

async function checkAiBan(url) {
  const res = await ui.send('aiBanReason', { url });
  if (res?.data) throw aiBanError(res.data);
}

// 미니 HUD SUMMARY 칸에 놓은 링크도 같은 방법으로 읽는다(panel-summary.js). → { text, title, url }
export const readLinkPage = (url, signal) => readPage(url, signal);

async function readPage(url, signal) {
  await checkAiBan(url);
  const { html, finalUrl } = await download(url, signal);
  // DOMParser로 만든 문서에서는 스크립트가 실행되지 않는다.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const reason = guard.pageReason(doc);
  if (reason) throw aiBanError(reason);
  if (finalUrl !== url) await checkAiBan(finalUrl); // 다른 주소로 옮겨 갔을 때
  const pageTitle = doc.title;
  let article = null;
  try {
    article = new Readability(doc).parse();
  } catch (e) {
    console.warn('본문 추출:', e.message); // 아래에서 본문을 못 찾은 것으로 안내한다
  }
  const text = (article?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  if (text.length < MIN_TEXT) throw pageError('other');
  return { text, title: article.title || pageTitle, url: finalUrl };
}

async function readVideo(id, confirmed, signal) {
  try {
    const { title, url, data } = await summarizeVideo(id, { confirmed, signal, isOpen: () => ui.busy });
    return { text: '', title, url, data };
  } catch (e) {
    if (e.reason) guard.log(e.reason);
    throw e;
  }
}

// text/uri-list에서 첫 주소만 쓴다. #으로 시작하는 줄은 주석이다.
function droppedUrl(data) {
  const line = data.getData('text/uri-list').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#')) ?? '';
  return /^https?:/i.test(line) ? normalizeUrl(line) : null;
}

// 즐겨찾기 정렬과, 창이 열려 있을 때의 입력은 건드리지 않는다.
function isLinkDrag(e) {
  const { types } = e.dataTransfer;
  return (
    types.includes('text/uri-list') &&
    !types.includes('application/x-visor-shortcut') &&
    !document.querySelector('dialog[open]')
  );
}

let reading = null; // 본문을 받는 중인 요청

async function drop(e) {
  document.body.classList.remove('link-drag');
  if (!isLinkDrag(e)) return;
  e.preventDefault(); // 그 주소로 이동하지 않게
  const url = droppedUrl(e.dataTransfer);
  // 팝업은 놓은 자리와 상관없이 코어 아래 가운데에 띄운다.
  const core = document.querySelector('#core-button').getBoundingClientRect();
  const at = { center: core.left + core.width / 2, top: core.bottom + 12 };

  ui.mount(await css);
  ui.close(); // 앞서 놓은 링크는 그만둔다
  const id = url ? videoId(url) : '';
  let confirmed = false; // 긴 영상을 요약해도 되는지 물어봤다
  ui.summarize(async () => {
    reading?.abort();
    reading = new AbortController();
    ui.showLoading(at, id ? '영상을 보고 요약하는 중… 긴 영상은 1~2분 걸려요.' : '페이지를 읽고 요약하는 중…');
    if (id) {
      return readVideo(id, confirmed, reading.signal).catch((e) => {
        confirmed ||= e.kind === 'confirm';
        throw e;
      });
    }
    if (!url) throw Object.assign(new Error('웹페이지(http·https) 링크만 요약할 수 있어요.'), { kind: 'other' });
    return readPage(url, reading.signal);
  }, at);
}

const css = fetch(chrome.runtime.getURL('content/popup.css')).then((res) => res.text());

export function initLinkDrop() {
  document.addEventListener('dragover', (e) => {
    if (!isLinkDrag(e)) return;
    e.preventDefault();
    document.body.classList.add('link-drag');
  });
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) document.body.classList.remove('link-drag');
  });
  document.addEventListener('drop', drop);
}
