// F19 사이드 패널의 요약·번역(F23) 결과: V 버튼으로 고르거나 끌어다 놓은 글을 요약해 보여 주고 읽는다. 떠 있는 창은 마지막 결과를 저장해, 페이지를 옮겨 다시 뜨면 이어서 보여 준다.
import { resultDoc } from './summary-doc.js';
import { saveMemo } from './memo.js';
import { saveDoc } from './vault.js';
import { docText } from './telegram.js';
import { askPhone, phoneText, shopLinks } from './phone-button.js';
import { findVoice, isReading, onReading, startReading, stopReading } from './reader.js';
import { saveWord } from './words.js';
import { readLinkPage } from './link-drop.js';
import { scanDropped } from './actions.js';
import { summaryKey } from './float.js';
import { isProductTab, productKey, tabCard, textCard } from './price.js';
import { showCardHere } from './mail-view.js';
import { el } from './utils.js';
import { summarizeVideo, videoId, videoUrl } from './youtube.js';

const KEY = 'panel-summary'; // 읽기 이름
const section = document.querySelector('#summary');
const box = document.querySelector('#summary-body');
const dropHint = document.querySelector('#drop-hint');
const MIN_TEXT = 50;
const MAX_PRODUCT_TEXT = 100; // 상품 페이지에서 이보다 짧은 글을 놓으면 가격 비교 (F30)
const LINK_TIMEOUT_MS = 20000; // 놓은 링크의 본문·이미지 받기
const SCAN_TIMEOUT_MS = 60000; // 놓은 이미지 스캔
const guard = globalThis.VisorGuard; // content/ai-guard.js

let turn = 0; // 닫거나 새로 요약하면 올라가, 늦게 온 결과를 버린다
let busy = false;
let shown = null; // 지금 보여 주는 글 { text, title, url, mode, tab: 상품 페이지의 탭, data: 결과 }. 가격만 보는 중이면 text가 없다
let onClosed = () => {};
let savedKey = ''; // 마지막 결과를 저장할 이름. 사이드 패널이면 ''
let renderRead = () => {};

const button = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });

function show(nodes, buttons, { error = false } = {}) {
  section.classList.toggle('error', error);
  section.classList.add('active');
  box.replaceChildren(...nodes, el('div', { className: 'actions' }, ...buttons));
  section.scrollIntoView({ block: 'nearest' });
}

function showEmpty() {
  section.classList.remove('error', 'active');
  box.replaceChildren(el('p', { className: 'hint', textContent: '웹페이지에서 글을 드래그해 V를 누르거나, 선택한 글이나 유튜브 영상 링크를 여기에 끌어다 놓으면 요약해요. 요약한 뒤 [번역]을 누르면 번역해요. 상품 페이지에서 상품명을 놓으면 가격을 비교해요. 이미지를 놓으면 비슷한 상품을 찾아요.' }));
}

function close() {
  turn++;
  busy = false;
  shown = null;
  renderRead = () => {};
  if (isReading(KEY)) stopReading();
  showEmpty();
  onClosed();
  if (savedKey) chrome.storage.session.remove(savedKey);
}

// 떠 있는 창의 마지막 결과를 저장한다. card가 있으면 가격 비교. 크롬을 끄면 지워진다.
function remember({ tab, ...page }, card = null) {
  const saved = { page: { ...page, tab: tab && { id: tab.id, url: tab.url } }, card };
  if (savedKey) chrome.storage.session.set({ [savedKey]: saved }).catch((e) => console.warn('요약 저장:', e.message));
}

async function restore() {
  const saved = (await chrome.storage.session.get(savedKey))[savedKey];
  if (!saved || turn) return; // 그사이 새로 요약하고 있다
  if (saved.card) showPriceCard(saved.page, saved.card, turn);
  else showResult(saved.page, saved.page.data, { silent: true });
}

// F29 고른 글을 AI 없이 출처와 함께 메모로 저장한다.
function memoButton({ text, url }) {
  if (!text) return ''; // 영상
  const memo = button('메모', async () => {
    memo.disabled = true;
    try {
      await saveMemo({ text, url });
      memo.textContent = '메모됨';
    } catch (e) {
      console.error(e);
      memo.textContent = '다시 시도';
      memo.disabled = false;
    }
  });
  return memo;
}

function showError({ kind, message }, page) {
  const buttons = [];
  if (kind === 'confirm') buttons.push(button('요약하기', () => run({ ...page, confirmed: true }))); // 긴 영상을 요약할지 물어본다
  if (kind === 'retry') buttons.push(button('다시 시도', () => run(page)));
  if (kind === 'key') buttons.push(button('설정 열기', () => chrome.runtime.openOptionsPage()));
  show([el('p', { textContent: message })], [...buttons, ...priceSwitch(page), memoButton(page), button('닫기', close)], { error: kind !== 'confirm' });
}

function saveButton(doc) {
  const save = button('Vault에 저장', async () => {
    save.disabled = true;
    try {
      await saveDoc(doc);
      save.textContent = '저장됨';
    } catch (e) {
      console.error(e);
      save.textContent = '저장 실패 · 다시 시도';
      save.disabled = false;
    }
  });
  return save;
}

// 단어 한 줄: 단어·품사·뜻·[☆ 저장]
function wordRow(word, url) {
  const save = button('☆ 저장', async () => {
    save.disabled = true;
    try {
      await saveWord(word, url);
      save.textContent = '★ 저장됨';
    } catch (e) {
      console.error(e);
      save.textContent = '다시 시도';
      save.disabled = false;
    }
  });
  save.setAttribute('aria-label', `${word.word} 단어장에 저장`);
  return el(
    'div',
    { className: 'word' },
    el('strong', { textContent: word.word }),
    el('span', { className: 'hint', textContent: word.pos }),
    el('span', { className: 'meaning', textContent: word.meaning }),
    save,
  );
}

// F31 영상의 주요 장면. 시각을 누르면 그 지점부터 재생한다. 그 영상을 보고 있으면 그 탭에서.
function sceneRow({ time, text, url }) {
  const link = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: time });
  link.addEventListener('click', async (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const tab = await activeTab();
    if (videoId(tab?.url ?? '') !== videoId(url)) return chrome.tabs.create({ url });
    // 떠 있는 창이 닫히지 않게 페이지를 새로 열지 않고 재생 위치만 옮긴다.
    const seek = (at) => {
      const video = document.querySelector('video.html5-main-video, video');
      if (video) video.currentTime = at;
      video?.play();
      return Boolean(video);
    };
    const at = Number(new URL(url).searchParams.get('t'));
    const [moved] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: seek, args: [at] }).catch(() => []);
    if (!moved?.result) chrome.tabs.update(tab.id, { url });
  });
  return el('li', {}, link, ` ${text}`);
}

// 결과의 내용
function contents(mode, { lines, keywords, translation, words = [], cut, scenes = [] }, url) {
  const nodes = [];
  if (mode === 'summarize') {
    nodes.push(
      el('ol', {}, ...lines.map((textContent) => el('li', { textContent }))),
      el('p', { className: 'keywords', textContent: keywords.map((k) => `#${k}`).join('  ') }),
    );
  }
  if (scenes.length) nodes.push(el('ul', { className: 'scenes' }, ...scenes.map(sceneRow)));
  if (mode === 'translate') nodes.push(el('p', { className: 'translation', textContent: translation }));
  if (cut) nodes.push(el('p', { className: 'hint', textContent: '글이 길어 앞부분만 번역했어요.' }));
  return [...nodes, ...words.map((w) => wordRow(w, url))];
}

// silent면 바로 읽지 않는다.
async function showResult(page, data, { silent = false } = {}) {
  shown = page;
  remember(page);
  const { title, url, mode } = page;
  const id = turn;
  const source = url ? new URL(url).hostname || url : '';
  const sourceLine = el('p', { className: 'hint', textContent: `출처: ${source || '없음'}` });
  if (mode === 'word') return show([...contents(mode, data, url), sourceLine], [...priceSwitch(page), memoButton(page), button('닫기', close)]);

  const doc = resultDoc({ ...data, mode, title: title || source || '드래그한 글', url });
  const speech = mode === 'translate' ? data.translation : data.lines.join('\n');
  const hint = el('p', { className: 'hint', hidden: true });
  const setHint = (text) => {
    hint.textContent = text;
    hint.hidden = !text;
  };

  const play = button('▶ 읽기', () => read());
  const stop = button('■ 정지', stopReading);
  const read = () => {
    setHint('');
    startReading(KEY, speech, () => {}, { english: data.to === 'en' }); // 소리가 나는지는 js/voice-status.js가 보여 준다
  };
  renderRead = () => {
    play.disabled = isReading(KEY);
    stop.disabled = !isReading(KEY);
  };
  renderRead();
  const [next, label] = mode === 'translate' ? ['summarize', '요약'] : ['translate', '번역'];
  const other = page.video ? '' : button(label, () => summarizePage({ ...page, mode: next })); // 같은 글로 요약 ↔ 번역
  play.hidden = stop.hidden = true;

  show(
    [
      el('strong', { textContent: doc.title }),
      ...contents(mode, data, url),
      sourceLine,
      hint,
      askPhone(docText(doc)), // "폰으로 보낼까요?" 줄. 읽기는 speech만 읽는다
    ],
    [play, stop, ...priceSwitch(page), saveButton(doc), memoButton(page), other, button('닫기', close)],
  );

  const voice = await findVoice();
  if (id !== turn) return; // 기다리는 동안 닫혔다
  if (!voice) return setHint('한국어 음성이 없어 읽지 못해요. Windows 설정에서 한국어 음성을 추가하세요.');
  play.hidden = stop.hidden = false;
  if (!silent && mode !== 'translate') read(); // 요약·유튜브 요약만 바로 읽는다. 번역은 [▶ 읽기]로만
}

const LOADING = { summarize: '요약하는 중…', translate: '번역하는 중…', word: '단어 뜻을 찾는 중…' };

async function run(page) {
  const id = ++turn;
  shown = page;
  page.data = null;
  stopReading();
  dropHint.hidden = true;
  if (page.aiBanned) {
    guard.log(page.aiBanned);
    return showError({ kind: 'other', message: guard.MESSAGE }, page);
  }
  busy = true;
  const loading = page.video ? '영상을 보고 요약하는 중… 긴 영상은 1~2분 걸려요.' : page.link ? '페이지를 읽고 요약하는 중…' : LOADING[page.mode];
  show([el('p', { className: 'hint', textContent: loading })], [button('닫기', close)]);
  let res;
  try {
    // 놓은 사이트 링크: 새 탭 HUD 링크 놓기와 같은 방법(로그인 정보 없이 받아 본문만, AI 금지 사이트 확인)으로 본문을 읽는다.
    if (page.link) {
      Object.assign(page, await readLinkPage(page.link, AbortSignal.timeout(LINK_TIMEOUT_MS)), { link: '', tab: null });
      if (id !== turn) return;
    }
    if (page.tab === undefined && !page.video) page.tab = await productTab(page.url);
    if (id !== turn) return; // 그사이 닫았다
    if (page.video) res = await runVideo(page, () => id === turn);
    else res = await chrome.runtime.sendMessage({ type: 'summarize', text: page.text, url: page.url, mode: page.mode });
  } catch (e) {
    if (e.kind) res = { ok: false, kind: e.kind, message: e.message };
    else console.error(e);
  }
  if (id !== turn) return;
  busy = false;
  if (res?.reason) guard.log(res.reason);
  if (res?.ok) {
    page.data = res.data;
    showResult(page, res.data);
  } else showError(res ?? { kind: 'retry', message: '처리하지 못했어요. 다시 시도하세요.' }, page);
}

// ── 유튜브 영상 (F31) ──

async function runVideo(page, isOpen) {
  try {
    const { title, data } = await summarizeVideo(page.video, { confirmed: page.confirmed, isOpen });
    page.title = title;
    return { ok: true, data };
  } catch (e) {
    if (!e.kind) throw e;
    return { ok: false, kind: e.kind, message: e.message, reason: e.reason };
  }
}

const summarizeVideoPage = (id) => summarizePage({ video: id, text: '', title: '', url: videoUrl(id) });

// 놓은 사이트 링크(http·https)의 본문을 요약한다. 본문 읽기는 run()이 한다.
function summarizeLink(link) {
  if (!/^https?:/i.test(link)) return showHint('웹페이지(http·https) 링크만 요약할 수 있어요.');
  showHint('');
  return summarizePage({ link, text: '', title: '', url: link, mode: 'summarize' });
}

// 유튜브 영상을 보고 있을 때만 [이 영상 요약]을 보여 준다.
function initVideo() {
  const watch = document.querySelector('#video-summary');
  const check = async () => (watch.hidden = !videoId((await activeTab())?.url ?? ''));
  watch.addEventListener('click', async () => {
    const id = videoId((await activeTab())?.url ?? '');
    if (id) summarizeVideoPage(id);
  });
  chrome.tabs.onActivated.addListener(check);
  chrome.tabs.onUpdated.addListener((tabId, change) => (change.url || change.status) && check());
  check();
}

// 고른 글 { text, title, url }을 mode대로 요약·번역하거나 단어 뜻을 찾는다. 끝나거나 닫으면 true. 이미 요약하는 중이면 부르지 않고 false.
export async function summarizePage(page) {
  if (busy) return false;
  const closed = new Promise((resolve) => (onClosed = resolve));
  await Promise.race([run({ ...page, mode: page.mode ?? 'summarize' }), closed]);
  return true;
}

// ── 가격 비교 (F30) ── 보고 있는 탭의 상품을 이 칸에 카드로 보여 준다. 소리는 [▶ 읽기]를 눌렀을 때만 낸다.

function showHint(message) {
  dropHint.textContent = message;
  dropHint.hidden = !message;
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// 보고 있는 탭이 상품 페이지면 그 탭, 아니면 null. url을 주면 그 주소일 때만.
async function productTab(url) {
  const tab = await activeTab();
  if (!/^https?:/.test(tab?.url ?? '') || (url && url !== tab.url)) return null;
  return (await isProductTab(tab.id)) ? tab : null;
}

const priceSwitch = (page) => (page.tab ? [button('가격 비교로 보기', () => !busy && showPrice(page, () => cardOf(page)))] : []);

const BACK = { summarize: '요약으로 보기', translate: '번역으로 보기', word: '단어 뜻으로 보기' };

// 받아 둔 결과가 있으면 AI를 다시 부르지 않는다.
function textSwitch(page) {
  if (!page.text && !page.video) return [];
  const back = () => {
    if (busy) return;
    turn++;
    stopReading();
    if (page.data) showResult(page, page.data);
    else summarizePage(page);
  };
  return [button(BACK[page.mode] ?? BACK.summarize, back)];
}

// 짧은 글은 상품명으로 보고, 긴 글이면 그 페이지의 상품을 비교한다.
async function cardOf({ text, tab, aiBanned }) {
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  if (!now?.url || productKey(now.url) !== productKey(tab.url)) {
    throw Object.assign(new Error('상품 페이지가 바뀌었어요. 그 상품을 다시 열고 눌러 주세요.'), { kind: 'other' });
  }
  return text.length <= MAX_PRODUCT_TEXT ? textCard(text, now, { banned: Boolean(aiBanned) }) : tabCard(now, { text });
}

async function showPrice(page, getCard) {
  const id = ++turn;
  shown = page;
  renderRead = () => {};
  stopReading();
  showHint('');
  busy = true;
  show([el('p', { className: 'hint', textContent: '가격을 비교하는 중…' })], [button('닫기', close)]);
  let card;
  try {
    card = await getCard();
  } catch (e) {
    if (!e.kind) console.error(e);
    if (id !== turn) return;
    busy = false;
    const textContent = e.kind ? e.message : '가격을 비교하지 못했어요. 다시 시도하세요.';
    return show([el('p', { textContent })], [...textSwitch(page), button('닫기', close)], { error: true });
  }
  if (id !== turn) return;
  busy = false;
  showPriceCard(page, card, id);
}

async function showPriceCard(page, card, id) {
  shown = page;
  remember(page, card);
  const best = card.seen?.rows.find((r) => r.best);
  const speech = [card.heading, ...card.lines, best ? `내가 본 최저가는 ${best.shop} ${best.price}` : ''].filter(Boolean).join('\n');
  const play = button('▶ 읽기', () => startReading(KEY, speech));
  const stop = button('■ 정지', stopReading);
  play.hidden = stop.hidden = true;
  renderRead = () => {
    play.disabled = isReading(KEY);
    stop.disabled = !isReading(KEY);
  };
  renderRead();
  const host = el('div', {});
  // 카드 아래 "폰으로 보낼까요?": 제목+가격 줄+상품 페이지·쇼핑몰 검색 링크. 읽기는 speech만 읽는다
  const phone = askPhone(async () =>
    phoneText({ title: `가격 비교: ${card.heading}`, body: speech.split('\n').slice(1).join('\n'), links: [page.tab?.url && `상품 페이지: ${page.tab.url}`, ...(await shopLinks(card))] }),
  );
  show([host, phone], [play, stop, ...textSwitch(page)]);
  await showCardHere(card, { host, onClose: () => id === turn && close() });
  if (await findVoice()) play.hidden = stop.hidden = false;
}

function initPriceCheck() {
  document.querySelector('#price-check').addEventListener('click', async () => {
    if (busy) return;
    showPrice(shown ?? {}, async () => tabCard(await activeTab()));
  });
}

// ── 글·이미지 놓기 ──

let ownDrag = false; // 패널 안에서 시작한 끌기

// 링크·파일이 아니라 글을 끌고 있는지
function isTextDrag({ dataTransfer: { types } }) {
  return !ownDrag && types.includes('text/plain') && !types.includes('text/uri-list') && !types.includes('Files');
}

// 웹페이지의 이미지나 링크를 끌고 있는지. 이미지인지 유튜브 영상인지는 놓아야 알 수 있다.
const isImageDrag = ({ dataTransfer: { types } }) => !ownDrag && types.includes('text/uri-list');

// ── 놓은 이미지 스캔 (F36) ── 그림을 받아 스캔(Gemini 1회, 상품이면 가격 비교 카드)하고 결과를 이 칸에 보여 준다. 그림은 저장하지 않는다.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const GEMINI_IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];

const base64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// Gemini가 읽지 못하는 꼴(gif·svg·bmp 등)은 PNG로 바꾼다.
async function imageBlob(src) {
  const res = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(LINK_TIMEOUT_MS) });
  const blob = await res.blob();
  if (!res.ok || !blob.type.startsWith('image/')) throw Object.assign(new Error('이미지를 받지 못했어요.'), { kind: 'other' });
  if (blob.size > MAX_IMAGE_BYTES) throw Object.assign(new Error('이미지가 너무 커요(4MB 이하).'), { kind: 'other' });
  if (GEMINI_IMAGES.includes(blob.type)) return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

async function scanDroppedImage(src) {
  if (busy) return;
  if (!/^(https?:|data:image\/)/.test(src)) return showHint(src ? '인터넷 주소(http·https)가 있는 이미지만 스캔할 수 있어요.' : '글이나 이미지, 링크를 놓아 주세요.');
  showHint('');
  const id = ++turn;
  shown = null;
  busy = true;
  stopReading();
  show([el('p', { className: 'hint', textContent: '이미지를 보고 알아보는 중…' })], [button('닫기', close)]);
  let result;
  try {
    const tab = await activeTab();
    const blob = await imageBlob(src);
    // tabId를 주지 않아 페이지 상품 정보로 건너뛰지 않고 그림 자체를 본다. 제목·주소는 AI 금지 확인과 이름 단서로만 쓴다.
    const shot = { data: await base64(blob), mimeType: blob.type, url: tab?.url ?? '', title: tab?.title ?? '' };
    result = await scanDropped(shot, AbortSignal.timeout(SCAN_TIMEOUT_MS));
  } catch (e) {
    if (!e.kind) console.error(e);
    result = { message: e.kind ? e.message : '이미지를 스캔하지 못했어요. 다시 시도하세요.', error: true };
  }
  if (id !== turn) return;
  busy = false;
  const body = typeof result.message === 'string' ? el('p', { textContent: result.message }) : result.message;
  const phone = result.error ? [] : [askPhone(`${result.title ?? '스캔'}\n\n${result.phoneBody ?? result.speech ?? ''}`)];
  show([body, ...phone], [button('닫기', close)], { error: Boolean(result.error) });
}

// 보고 있는 탭에서 고른 글(바깥 페이지와 iframe 중 가장 긴 것). 읽을 수 없는 페이지면 ''
async function pageSelection() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!/^(https?|file):/.test(tab?.url ?? '')) return '';
  try {
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => String(getSelection() ?? '').trim() });
    return frames.map((f) => f.result ?? '').sort((a, b) => b.length - a.length)[0] ?? '';
  } catch {
    return '';
  }
}

// 보고 있는 탭의 페이지가 AI 이용을 막는 이유. 바깥 페이지와, 글을 고른 iframe을 본다. 막지 않으면 ''.
async function pageBanReason(tabId) {
  const inject = (details) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, ...details });
  try {
    await inject({ files: ['content/ai-guard.js'] }); // 이미 있으면 그대로 쓴다
    const frames = await inject({
      func: () => (window === window.top || String(getSelection()).trim() ? globalThis.VisorGuard.pageReason(document) : ''),
    });
    return frames.map((f) => f.result).find(Boolean) ?? '';
  } catch {
    return ''; // PDF나 웹스토어처럼 읽을 수 없는 페이지
  }
}

// 보고 있는 탭의 제목과 주소. 크롬 설정 화면처럼 웹페이지가 아니면 비운다.
async function currentPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!/^(https?|file):/.test(tab?.url ?? '')) return { title: '', url: '' };
  return { title: tab.title ?? '', url: tab.url, aiBanned: guard.listReason(new URL(tab.url).hostname) || (await pageBanReason(tab.id)) };
}

function onDragOver(e) {
  if (e.target.closest?.('input, textarea')) return section.classList.remove('drop-target');
  e.preventDefault(); // 링크나 파일을 놓아도 패널이 그 주소로 이동하지 않게
  const ok = isImageDrag(e) || (isTextDrag(e) && !busy); // 미니 HUD 어디에 놓아도 받는다
  e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
  section.classList.toggle('drop-target', ok);
  document.body.classList.toggle('text-drag', isTextDrag(e) || isImageDrag(e));
}

function endDrag() {
  ownDrag = false;
  section.classList.remove('drop-target');
  document.body.classList.remove('text-drag');
}

async function onDrop(e) {
  console.debug('[VISOR drop]', 'side panel drop', [...e.dataTransfer.types], { textLength: e.dataTransfer.getData('text/plain').length, defaultPrevented: e.defaultPrevented, target: e.target?.nodeName });
  if (e.defaultPrevented) return endDrag(); // SEND 칸처럼 다른 곳이 받았다
  const isLink = isImageDrag(e);
  const ok = isLink || isTextDrag(e);
  endDrag();
  if (e.target.closest?.('input, textarea')) return;
  e.preventDefault();
  if (!ok) return;
  const data = e.dataTransfer;
  const doc = new DOMParser().parseFromString(data.getData('text/html'), 'text/html'); // 스크립트도 이미지도 불러오지 않는다
  const image = doc.querySelector('img[src]')?.getAttribute('src') ?? '';
  const dropped = { text: data.getData('text/plain'), links: data.getData('text/uri-list'), image, isLink };
  takeDrop({ ...dropped, selection: isLink && !image ? await pageSelection() : '' });
}

// 놓은 것을 처리한다. 떠 있는 창에서는 페이지(content/float.js)가 대신 받아 넘긴다.
// text: 글, links: text/uri-list, image: 이미지 주소, isLink: 링크나 이미지를 끌었는지, selection: 그 페이지에서 고른 글
export async function takeDrop({ text: dragged, links, image, isLink: linkDrag, selection = '' }) {
  const link = links.split(/\r?\n/).find((l) => l && !l.startsWith('#')) ?? '';
  if (linkDrag && videoId(link)) {
    showHint('');
    return summarizeVideoPage(videoId(link));
  }
  // 위키백과처럼 링크가 많은 글을 링크 위에서 끌면 크롬은 링크(주소)를 끈 것으로 넘긴다. 이미지가 아니고 고른 글이 있으면 그 글로 본다.
  // 미니 HUD는 바깥 페이지의 선택만 넘겨 오므로, 비었으면 iframe(다른 출처 포함)의 선택까지 찾는다.
  if (linkDrag && !image && !selection.trim()) selection = await pageSelection();
  const asText = Boolean(linkDrag && !image && selection.trim());
  const isLink = linkDrag && !asText;
  const raw = asText ? selection : dragged;
  // 드롭 경로 확인용 기록. path: 어느 글을 썼는지(selection·dragged), then: 다음에 하는 일
  const log = (then, extra = {}) => console.debug('[VISOR drop]', '6 panel takeDrop', [], { draggedLength: dragged.length, selectionLength: selection.length, path: asText ? 'selection' : 'dragged', linkDrag, image: Boolean(image), busy, then, ...extra });
  // 이미지 → 스캔, 사이트 링크 → 그 페이지 본문 요약
  if (isLink) return image ? (log('scan image'), scanDroppedImage(image)) : (log('summarize link page', { link }), summarizeLink(link));
  if (busy) return log('stop: busy');
  const text = raw.trim();
  if (videoId(text)) return summarizeVideoPage(videoId(text)); // 주소만 골라 놓았다
  const tab = text && text.length <= MAX_PRODUCT_TEXT ? await productTab() : undefined;
  if (busy) return log('stop: busy');
  log(tab ? 'price' : text.length < MIN_TEXT ? 'stop: too short' : '7 summarize', { textLength: text.length });
  if (tab) {
    const page = { text, ...(await currentPage()), mode: 'summarize', tab };
    if (!busy) showPrice(page, () => cardOf(page));
    return;
  }
  dropHint.hidden = text.length >= MIN_TEXT;
  if (text.length < MIN_TEXT) {
    dropHint.textContent = `글이 너무 짧아요. ${MIN_TEXT}자 이상 선택해 주세요. (지금 ${text.length}자)`;
    return;
  }
  summarizePage({ text, ...(await currentPage()) });
}

function initDrop() {
  document.addEventListener('dragstart', () => (ownDrag = true));
  document.addEventListener('dragend', endDrag);
  document.addEventListener('dragenter', onDragOver);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', (e) => !e.relatedTarget && !ownDrag && endDrag());
  document.addEventListener('drop', onDrop);
}

// ── 드래그 도구를 못 쓰는 페이지 ── 크롬이 확장 스크립트를 막는 곳(chrome://·웹 스토어 등), PDF 뷰어, 캔버스로 그리는 문서(구글 문서·시트·슬라이드)
const CANVAS_DOCS = /^https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\//;

async function dragBlocked(tabId) {
  const tab = tabId === undefined ? null : await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.url?.startsWith(chrome.runtime.getURL(''))) return false; // VISOR 새 탭은 HUD가 맡는다
  if (CANVAS_DOCS.test(tab.url ?? '')) return true;
  try {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: () => document.contentType });
    return frame?.result === 'application/pdf';
  } catch {
    return tab.status === 'complete'; // 읽는 중이면 아직 모른다
  }
}

function initDragBlocked(tabId) {
  const note = document.querySelector('#drag-blocked');
  let turn = 0;
  const render = async (id) => {
    const mine = ++turn;
    const blocked = await dragBlocked(id);
    if (mine === turn) note.hidden = !blocked;
  };
  if (tabId !== null) {
    render(tabId);
    chrome.tabs.onUpdated.addListener((id, change) => id === tabId && change.status === 'complete' && render(tabId));
    return;
  }
  // 사이드 패널: 보고 있는 탭을 따라간다
  const active = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  active().then(render);
  chrome.tabs.onActivated.addListener(({ tabId: id }) => render(id));
  chrome.tabs.onUpdated.addListener(async (id, change) => change.status === 'complete' && id === (await active()) && render(id));
}

// tabId: 떠 있는 창이면 그 창이 뜬 탭
export function initPanelSummary(tabId) {
  initDragBlocked(tabId);
  initDrop();
  initPriceCheck();
  initVideo();
  onReading(() => renderRead());
  showEmpty();
  if (tabId === null) return;
  savedKey = summaryKey(tabId);
  restore();
}
