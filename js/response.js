// F21 AI 응답 영역: 검색 바 위 카드에 답변·안내·오류를 보여 준다.
import { get } from './storage.js';
import { findVoice, isReading, onReading, readLabel, startReading, stopReading, toSpeech } from './reader.js';
import { askPhone } from './phone-button.js';

const card = document.querySelector('#response');
const text = document.querySelector('#response-text');
const action = document.querySelector('#response-action');
let onAction = null;
let onClosed = null;

// ── 음성 읽기 (F14) ──
const read = document.querySelector('#response-read');
let speechText = '';
let speechKey = 'card';

function toggleRead() {
  cancelClose();
  if (isReading(speechKey)) stopReading();
  else startReading(speechKey, speechText);
}

function renderRead() {
  read.textContent = `${readLabel(speechKey)} ${isReading(speechKey) ? '정지' : '읽기'}`;
}

// ── 자동 닫기: 클릭으로 실행해 자동 읽기가 끝까지 끝난 카드만 닫는다 ──
const CLOSE_MS = 5000; // 다 읽고 나서 닫기까지 기다리는 시간
let closing = false;
let closeTimer;

// 마우스를 올려 두었거나 카드 안의 체크박스·버튼을 쓰는 중이면 기다리고, 벗어나면 다시 센다.
function countDown() {
  clearTimeout(closeTimer);
  if (!closing || card.matches(':hover, :focus-within')) return;
  closeTimer = setTimeout(hideResponse, CLOSE_MS);
}

function cancelClose() {
  closing = false;
  clearTimeout(closeTimer);
}

// 읽을 글이 있고 한국어 목소리도 있으면 읽기 버튼을 보여 준다.
async function setSpeech(speech, key, autoRead, autoClose, alwaysRead = false) {
  cancelClose();
  if (isReading(speechKey)) stopReading();
  read.hidden = true;
  const plain = toSpeech(speech);
  speechText = plain;
  speechKey = key;
  renderRead();
  if (!plain) return;
  const [settings, voice] = await Promise.all([get('settings'), findVoice()]);
  if (!voice || speechText !== plain || card.hidden || !read.hidden) return; // 그사이 다른 내용으로 바뀌었다
  read.hidden = false;
  if (!autoRead || (!settings.autoRead && !alwaysRead)) return;
  startReading(key, plain, (error) => {
    if (error || !autoClose) return;
    closing = true;
    countDown();
  });
}

export const isResponseOpen = () => !card.hidden;

// message는 글자나 DOM 요소. doneLabel이 있으면 버튼은 한 번만 눌리고, 끝나면 그 글자로 바뀐다.
export function showResponse(
  message,
  {
    error = false,
    loading = false,
    actionLabel = '',
    doneLabel = '',
    onClick = null,
    onClose = null,
    speech = '', // 읽어 줄 글
    speechKey: key = 'card', // 저장한 문서면 파일 이름. Vault 피드의 ▶와 함께 움직인다
    autoRead = false, // 설정이 켜져 있으면 바로 읽는다
    autoClose = false, // 자동으로 다 읽으면 저절로 닫는다
    alwaysRead = false, // 설정 '자동 읽기'가 꺼져 있어도 읽는다("이 페이지 읽어줘")
    phone = null, // 폰으로 보낼 글(또는 글을 돌려주는 함수). 있으면 본문 아래에 "폰으로 보낼까요?"를 묻는다
  } = {},
) {
  text.replaceChildren(message, ...(phone && !error && !loading ? [askPhone(phone)] : [])); // 본문 끝에 "폰으로 보낼까요?" 줄
  text.scrollTop = 0;
  card.classList.toggle('loading', loading);
  card.classList.toggle('error', error);
  action.textContent = actionLabel;
  action.hidden = !actionLabel;
  action.disabled = false;
  action.dataset.done = doneLabel;
  onAction = onClick;
  onClosed = onClose;
  card.hidden = false;
  setSpeech(speech, key, autoRead, autoClose, alwaysRead);
}

export function hideResponse() {
  card.hidden = true;
  setSpeech('', 'card', false, false);
  onClosed?.();
  onClosed = null;
}

async function clickAction() {
  const run = onAction;
  const done = action.dataset.done;
  if (!done) return run?.();
  action.disabled = true;
  let label = done;
  try {
    await run();
  } catch (e) {
    console.error(e);
    label = '실패 · 다시 시도';
    if (onAction === run) cancelClose(); // 오류는 저절로 닫지 않는다
  }
  if (onAction !== run) return; // 그사이 다른 내용으로 바뀌었다
  action.textContent = label;
  action.disabled = label === done;
}

export function initResponse() {
  action.addEventListener('click', clickAction);
  read.addEventListener('click', toggleRead);
  for (const type of ['mouseenter', 'mouseleave', 'focusin']) card.addEventListener(type, countDown);
  card.addEventListener('focusout', () => setTimeout(countDown)); // 초점이 옮겨 간 뒤에 본다
  onReading(renderRead);
  document.querySelector('#response-close').addEventListener('click', hideResponse);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) hideResponse();
  });
}
