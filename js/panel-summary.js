// F19 사이드 패널의 요약·번역(F23) 결과: V 버튼으로 고르거나 끌어다 놓은 글을 요약해 보여 주고 읽는다. 페이지를 옮겨도 남는다.
import { resultDoc } from './summary-doc.js';
import { saveMemo } from './memo.js';
import { saveDoc } from './vault.js';
import { docText } from './telegram.js';
import { phoneButton } from './phone-button.js';
import { findVoice, isReading, onReading, startReading, stopReading } from './reader.js';
import { saveWord } from './words.js';
import { el } from './utils.js';

const KEY = 'panel-summary'; // 읽기 이름
const section = document.querySelector('#summary');
const box = document.querySelector('#summary-body');
const dropHint = document.querySelector('#drop-hint');
const MIN_TEXT = 50;
const guard = globalThis.VisorGuard; // content/ai-guard.js

let turn = 0; // 닫거나 새로 요약하면 올라가, 늦게 온 결과를 버린다
let busy = false;
let onClosed = () => {};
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
  box.replaceChildren(el('p', { className: 'hint', textContent: '웹페이지에서 글을 드래그해 V를 누르거나, 선택한 글을 여기에 끌어다 놓으면 요약해요. 요약한 뒤 [번역]을 누르면 번역해요.' }));
}

function close() {
  turn++;
  busy = false;
  renderRead = () => {};
  if (isReading(KEY)) stopReading();
  showEmpty();
  onClosed();
}

// F29 고른 글을 AI 없이 출처와 함께 메모로 저장한다.
function memoButton({ text, url }) {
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
  if (kind === 'retry') buttons.push(button('다시 시도', () => run(page)));
  if (kind === 'key') buttons.push(button('설정 열기', () => chrome.runtime.openOptionsPage()));
  show([el('p', { textContent: message })], [...buttons, memoButton(page), button('닫기', close)], { error: true });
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

// 결과의 내용
function contents(mode, { lines, keywords, translation, words = [], cut }, url) {
  const nodes = [];
  if (mode === 'summarize') {
    nodes.push(
      el('ol', {}, ...lines.map((textContent) => el('li', { textContent }))),
      el('p', { className: 'keywords', textContent: keywords.map((k) => `#${k}`).join('  ') }),
    );
  }
  if (mode === 'translate') nodes.push(el('p', { className: 'translation', textContent: translation }));
  if (cut) nodes.push(el('p', { className: 'hint', textContent: '글이 길어 앞부분만 번역했어요.' }));
  return [...nodes, ...words.map((w) => wordRow(w, url))];
}

async function showResult(page, data) {
  const { title, url, mode } = page;
  const id = turn;
  const source = url ? new URL(url).hostname || url : '';
  const sourceLine = el('p', { className: 'hint', textContent: `출처: ${source || '없음'}` });
  if (mode === 'word') return show([...contents(mode, data, url), sourceLine], [memoButton(page), button('닫기', close)]);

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
  const other = button(label, () => summarizePage({ ...page, mode: next })); // 같은 글로 요약 ↔ 번역
  play.hidden = stop.hidden = true;

  show(
    [
      el('strong', { textContent: doc.title }),
      ...contents(mode, data, url),
      sourceLine,
      hint,
    ],
    [play, stop, saveButton(doc), memoButton(page), other, phoneButton(docText(doc)), button('닫기', close)],
  );

  const voice = await findVoice();
  if (id !== turn) return; // 기다리는 동안 닫혔다
  if (!voice) return setHint('한국어 음성이 없어 읽지 못해요. Windows 설정에서 한국어 음성을 추가하세요.');
  play.hidden = stop.hidden = false;
  read();
}

const LOADING = { summarize: '요약하는 중…', translate: '번역하는 중…', word: '단어 뜻을 찾는 중…' };

async function run(page) {
  const id = ++turn;
  stopReading();
  dropHint.hidden = true;
  if (page.aiBanned) {
    guard.log(page.aiBanned);
    return showError({ kind: 'other', message: guard.MESSAGE }, page);
  }
  busy = true;
  show([el('p', { className: 'hint', textContent: LOADING[page.mode] })], [button('닫기', close)]);
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type: 'summarize', text: page.text, url: page.url, mode: page.mode });
  } catch (e) {
    console.error(e);
  }
  if (id !== turn) return;
  busy = false;
  if (res?.reason) guard.log(res.reason);
  if (res?.ok) showResult(page, res.data);
  else showError(res ?? { kind: 'retry', message: '처리하지 못했어요. 다시 시도하세요.' }, page);
}

// 고른 글 { text, title, url }을 mode대로 요약·번역하거나 단어 뜻을 찾는다. 끝나거나 닫으면 true. 이미 요약하는 중이면 부르지 않고 false.
export async function summarizePage(page) {
  if (busy) return false;
  const closed = new Promise((resolve) => (onClosed = resolve));
  await Promise.race([run({ ...page, mode: page.mode ?? 'summarize' }), closed]);
  return true;
}

// ── 글 놓기 ──

let ownDrag = false; // 패널 안에서 시작한 끌기

// 링크·파일이 아니라 글을 끌고 있는지
function isTextDrag({ dataTransfer: { types } }) {
  return !ownDrag && types.includes('text/plain') && !types.includes('text/uri-list') && !types.includes('Files');
}

const inSummary = (e) => e.target instanceof Node && section.contains(e.target);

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
  const ok = isTextDrag(e) && inSummary(e) && !busy;
  e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
  section.classList.toggle('drop-target', ok);
  document.body.classList.toggle('text-drag', isTextDrag(e));
}

function endDrag() {
  ownDrag = false;
  section.classList.remove('drop-target');
  document.body.classList.remove('text-drag');
}

async function onDrop(e) {
  const ok = isTextDrag(e) && inSummary(e) && !busy;
  endDrag();
  if (e.target.closest?.('input, textarea')) return;
  e.preventDefault();
  if (!ok) return;
  const text = e.dataTransfer.getData('text/plain').trim();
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

export function initPanelSummary() {
  initDrop();
  onReading(() => renderRead());
  showEmpty();
}
