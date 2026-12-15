// F7 통합 검색 바: 입력창 하나에 AI CMD / GOOGLE 모드.
import { get, updateSettings } from './storage.js';
import { showResponse, hideResponse } from './response.js';
import { canSearchSite, runCommand, runAction } from './actions.js';
import { readClose } from './tab-tidy.js';
import { isDaily } from './daily-hud.js';
import { searchWeb } from './sites.js';
import { isMemo } from './memo.js';
import { isScan } from './scan.js';
import { isQr } from './qr.js';
import { calcSkill } from './calc.js';
import { viewedTab } from './sessions.js';
import { downloadedFile } from './send-phone.js';
import { sendPhoneButton } from './send-phone-ui.js';
import { phoneText } from './phone-button.js';
import { docText } from './telegram.js';
import { el } from './utils.js';
import { closeList, initList, openList } from './list-popup.js';
import { listKind } from './list-kind.js';
import { saveDoc } from './vault.js';
import { setLatest } from './vault-feed.js';
import { startRun, lightSkill, pulse, flashError } from './hud.js';

const form = document.querySelector('#search-form');
const input = document.querySelector('#search-input');
const modeButton = document.querySelector('#mode-button');

// 커맨드 덱에서 고른 스킬의 입력 안내
const HINTS = {
  ask: '질문을 입력하세요 · 예: 리액트랑 뷰 차이가 뭐야?',
  schedule: '일정이나 할 일을 입력하세요 · 예: 내일 3시 팀 회의',
  open: '열 사이트를 입력하세요 · 예: 유튜브',
  vault: '찾을 문서를 입력하세요 · 예: 지난주 계획',
  tab: '찾을 탭 이름을 입력하세요 · 예: 유튜브',
};

let mode = 'GOOGLE';
let aiOnly = false; // 사이드 패널: 모드 전환 없이 AI 명령만 받는다
let chosen = ''; // 커맨드 덱에서 고른 스킬. 다음 입력은 라우터 없이 이 스킬로 실행한다
let running = null; // 실행 중인 AI 요청
let runningRoutine = ''; // 실행 중인 하루 리듬 스킬

function renderMode() {
  const ai = mode === 'AI';
  if (modeButton) {
    modeButton.textContent = ai ? 'AI CMD' : 'GOOGLE';
    modeButton.classList.toggle('ai', ai);
  }
  const hint = ai ? 'AI에게 명령하거나 질문하기' : '검색어 입력';
  input.placeholder = HINTS[chosen] ?? (aiOnly ? hint : `${hint} · Tab으로 전환`);
  for (const button of document.querySelectorAll('#deck .deck-main')) {
    button.classList.toggle('chosen', Boolean(chosen) && button.dataset.skills.split(' ').includes(chosen));
  }
}

async function setMode(next) {
  mode = next;
  renderMode();
  input.focus();
  hideResponse();
  updateSettings({ lastMode: mode });
  if (mode === 'AI') {
    const { geminiKey } = await get('settings');
    if (!geminiKey && mode === 'AI') showKeyNotice();
  }
}

function toggleMode() {
  chosen = '';
  setMode(mode === 'AI' ? 'GOOGLE' : 'AI');
}

function unchoose() {
  if (!chosen) return;
  chosen = '';
  renderMode();
}

// 커맨드 덱 [AI 명령]: AI CMD 입력창으로 커서를 옮기고, skill을 주면 그 명령 칩을 고른다(다음 입력은 라우터 없이 그 스킬로).
export function focusCommand(skill = '') {
  chosen = skill;
  setMode('AI');
  input.select();
}

// 커맨드 덱: 라우터·Gemini 없이 정해진 스킬(args 포함)이나 일(task(signal) → 결과)을 실행해 결과 카드로 보여 준다.
export const runDeckAction = (skill, text, args) => runAi((signal, onSkill) => runAction(skill, text, signal, onSkill, args), { clicked: true });
export const runDeckTask = (skill, task) => runAi((signal, onSkill) => (onSkill(skill), task(signal)), { clicked: true });

function showKeyNotice(message = '설정에서 Gemini API 키를 입력하세요.', error = false) {
  showResponse(message, {
    error,
    actionLabel: '설정 열기',
    onClick: () => chrome.runtime.openOptionsPage(),
  });
}

// 저장할 글(doc)이 있는 결과의 [Vault에 저장] 버튼
function saveButton({ doc }, onSaved) {
  if (!doc) return {};
  const save = async () => onSaved(await saveDoc(doc));
  return { actionLabel: 'Vault에 저장', doneLabel: '저장됨', onClick: save };
}

// Vault 피드 맨 위에 방금 실행한 결과를 올린다. 누르면 카드를 다시 연다.
function showLatest(skill, query, { message, doc, title, file }, options) {
  const readText = () => (typeof message === 'string' ? message : (message.dataset.summary ?? message.textContent));
  const latest = {
    skill,
    title: title ?? (query || readText()),
    // 카드의 목록에서 메모를 지우면 따라 바뀐다.
    get summary() {
      return (doc?.summary ?? (title ? '' : readText())).replace(/\s+/g, ' ');
    },
    file,
    // 이미 저장했으면 다시 저장하는 버튼을 빼고 연다.
    reopen: () => showResponse(message, doc && latest.file ? { ...options, actionLabel: '', onClick: null } : options),
  };
  return setLatest(latest);
}

// 설정 '자동 읽기'를 켜도 바로 읽지 않는 스킬. [읽기]를 눌렀을 때만 읽는다.
const NO_AUTO_READ = new Set(['scan', 'price', 'send', 'history', 'download']);

// "AI 한도 얼마나 남았어", "오늘 AI 몇 번 썼어": 라우터 없이 quota(AI 0회)
const isQuota = (text) => /(?:ai|에이아이|제미나이|gemini).*(?:한도|사용량|몇\s*번|남았|남은)|(?:남은|무료)\s*한도/i.test(text);

// 결과 카드 아래에 "폰으로 보낼까요?"를 묻는 스킬
const PHONE_SKILLS = new Set(['ask', 'wiki', 'scan', 'price']);

// 폰으로 보낼 글: 제목+본문+카드 안의 출처 링크+가격 비교 쇼핑몰 링크(result.links). 보낼 때 만든다.
function phoneOf(skill, query, result) {
  if (!PHONE_SKILLS.has(skill) || result.error) return null;
  const { message, doc, title, speech, phoneBody, links } = result;
  if (doc) return docText(doc);
  return async () => {
    const anchors = typeof message === 'string' ? [] : [...message.querySelectorAll('a[href]')].map((a) => `${a.textContent}: ${a.href}`);
    const body = phoneBody ?? speech ?? (typeof message === 'string' ? message : message.textContent);
    return phoneText({ title: title ?? query, body, links: [...anchors, ...((await links?.()) ?? [])] });
  };
}

// AI 명령 실행. task(signal, onSkill)은 보여 줄 결과를 돌려주고, 스킬이 정해지면 onSkill을 부른다.
// clicked는 글을 치지 않고 클릭으로 실행했는지. 이때만 다 읽은 카드를 저절로 닫는다.
// 카드를 닫거나 새로 물으면 이전 요청은 취소한다.
async function runAi(task, { clicked = false, query = '' } = {}) {
  closeList();
  running?.abort();
  const controller = new AbortController();
  running = controller;
  const endRun = startRun();
  let skill = '';
  const onSkill = (name) => {
    if (controller.signal.aborted) return;
    skill = name;
    lightSkill(name);
  };
  showResponse('생각하는 중…', { loading: true, onClose: () => controller.abort() });
  try {
    const result = await task(controller.signal, onSkill);
    if (controller.signal.aborted) return;
    if (result.list) {
      hideResponse();
      openList(result.list); // 저장 목록은 카드 대신 팝업으로 보여 준다
      return pulse();
    }
    const { message, error = false, speech, file } = result;
    const plain = !error && typeof message === 'string' ? message : '';
    let onSaved = () => {};
    const save = saveButton(result, (savedFile) => onSaved(savedFile));
    // private(비밀번호·글자 수): Vault 피드·폰으로 보내기·자동 읽기에 넣지 않는다
    const options = { error, speech: speech ?? plain, speechKey: file, phone: result.private ? null : phoneOf(skill, query, result), ...save, ...result.action };
    if (!error && !result.private) onSaved = showLatest(skill, query, result, options);
    showResponse(message, { ...options, autoRead: !error && !result.private && !NO_AUTO_READ.has(skill), autoClose: clicked && !result.keepOpen }); // 알림 목록은 저절로 닫지 않는다
    if (error) flashError();
    else pulse();
  } catch (e) {
    if (controller.signal.aborted) return;
    flashError();
    const step = skill ? `${skill} 실행` : '명령 이해';
    console.warn(`AI 명령 실패 (${step}):`, e.kind ?? '알 수 없음', e.message, query);
    if (e.kind === 'key') showKeyNotice(e.message, true);
    else if (e.kind === 'retry') {
      showResponse(e.message, { error: true, actionLabel: '다시 시도', onClick: () => runAi(task, { clicked, query }) });
    } else if (e.kind) showResponse(e.message, { error: true });
    else {
      console.error(e);
      showResponse(`명령을 실행하지 못했어요(${step} 단계). ${e.message}`, { error: true });
    }
  } finally {
    endRun();
  }
}

// F34 캡처·F40 PDF 카드: 저장한 곳과 [폰으로 보내기](저장한 파일을 그대로 보낸다)
const savedView = (text, id) =>
  el('div', {}, el('div', { textContent: text }), el('div', { className: 'answer-source' }, sendPhoneButton(async () => [await downloadedFile(id)])));

// F34 미니 HUD: "스샷", "스크린샷", "캡처"가 들어가면 AI 없이 지금 탭을 찍는다.
const isCapture = (text) => /스샷|스크린샷|캡처|캡쳐/.test(text);

async function capture() {
  hideResponse();
  const endRun = startRun();
  try {
    const { id: windowId } = await chrome.windows.getCurrent();
    const res = await chrome.runtime.sendMessage({ type: 'capture', windowId }).catch(() => null);
    if (!res?.ok) {
      flashError();
      return showResponse(res?.message ?? '캡처하지 못했어요. 확장프로그램을 새로고침하고 다시 시도하세요.', { error: true });
    }
    const { id, filename } = res.data;
    const open = () =>
      chrome.downloads.open(id).catch((e) => {
        console.warn('캡처 열기:', e.message);
        showResponse('파일을 열지 못했어요. 다운로드 폴더의 VISOR 폴더를 확인하세요.', { error: true });
      });
    showResponse(savedView(`캡처했어요.
다운로드 폴더/${filename}`, id), { actionLabel: '열기', onClick: open });
    pulse();
  } finally {
    endRun();
  }
}

// F40 "PDF"가 들어가면 AI 없이 지금 보는 탭 전체를 PDF로 저장한다. 새 탭 HUD면 그 전에 보던 탭.
const isPdf = (text) => /pdf/i.test(text);

// F40 지금 탭(새 탭 HUD는 직전 탭)을 PDF로 저장한다. 커맨드 덱 [PDF·QR]도 부른다.
export async function savePdf() {
  hideResponse();
  const endRun = startRun();
  try {
    const tab = await viewedTab();
    if (!tab) {
      flashError();
      return showResponse('이 페이지는 PDF로 저장할 수 없어요.', { error: true });
    }
    showResponse('PDF로 만드는 중…', { loading: true });
    const res = await chrome.runtime.sendMessage({ type: 'savePdf', tabId: tab.id }).catch(() => null);
    if (!res?.ok) {
      flashError();
      return showResponse(res?.message ?? 'PDF로 저장하지 못했어요. 확장프로그램을 새로고침하고 다시 시도하세요.', { error: true });
    }
    const { id, filename } = res.data;
    const open = () =>
      chrome.downloads.open(id).catch((e) => {
        console.warn('PDF 열기:', e.message);
        showResponse('파일을 열지 못했어요. 다운로드 폴더의 VISOR 폴더를 확인하세요.', { error: true });
      });
    showResponse(savedView(`PDF로 저장했어요.
다운로드 폴더/${filename}`, id), { actionLabel: '열기', onClick: open });
    pulse();
  } finally {
    endRun();
  }
}

// 코어·리듬 배지·커맨드 덱: 라우터 없이 바로 실행한다. 실행 중에 또 누르면 무시한다.
export async function runRoutine(name) {
  if (runningRoutine === name) return;
  runningRoutine = name;
  try {
    const { geminiKey } = await get('settings');
    if (geminiKey) await runAi((signal, onSkill) => runAction(name, '', signal, onSkill), { clicked: true });
    else showKeyNotice();
  } finally {
    if (runningRoutine === name) runningRoutine = '';
  }
}

async function submit(e) {
  e.preventDefault();
  const query = input.value.trim();
  if (!query) return;

  if (mode === 'GOOGLE') return searchWeb(query);

  // 일상 명령(지출·D-day·공휴일·택배·타이머·비밀번호·글자 수, js/daily.js): 라우터·Gemini 없이 코드로 먼저 고른다. 키가 없어도 된다.
  if ((!chosen || chosen === 'ask') && isDaily(query)) {
    input.select();
    unchoose();
    return runAi((signal, onSkill) => runAction('daily', query, signal, onSkill), { query });
  }

  // F38 "QR"·"큐알"이 들어가면 라우터·Gemini 없이 지금 탭 주소를 QR로 보여 준다. 키가 없어도 된다.
  if (isQr(query)) {
    input.select();
    unchoose();
    return runAi((signal, onSkill) => runAction('qr', query, signal, onSkill), { query });
  }

  // F40 "PDF"가 들어가면 라우터·Gemini 없이 지금 탭 전체를 PDF로 저장한다. 키가 없어도 된다.
  if (isPdf(query)) {
    input.select();
    unchoose();
    return savePdf();
  }

  // F39 숫자+연산·단위는 라우터 없이 바로 계산하고, 금액+통화(100달러 원화로)는 바로 fx로 보낸다. 키가 없어도 된다.
  const direct = !chosen || chosen === 'ask' ? calcSkill(query) : '';
  if (direct) {
    input.select();
    unchoose();
    return runAi((signal, onSkill) => runAction(direct, query, signal, onSkill), { query });
  }

  // F46 "이 탭 닫아줘"·"유튜브 탭 닫아줘"는 tab, "유튜브에서 쫀득 검색해줘"·"쫀득 검색해줘"는 open으로 라우터 없이(AI 0회).
  // 사이트가 내장 목록·쇼핑몰·즐겨찾기에 없으면("회사에서 쓸 노트북 찾아줘") 라우터에 맡긴다.
  const quick = !chosen ? (isQuota(query) ? 'quota' : readClose(query) ? 'tab' : (await canSearchSite(query)) ? 'open' : '') : '';
  if (quick) {
    input.select();
    unchoose();
    return runAi((signal, onSkill) => runAction(quick, query, signal, onSkill), { query });
  }

  // F36 "스캔"이 들어가면 라우터 없이 지금 화면을 찍어 스캔한다. "캡처한 거 스캔"도 스캔이다.
  const scan = isScan(query);
  if (aiOnly && isCapture(query) && !scan) {
    input.select();
    return capture();
  }

  // 종류만 말한 저장 목록은 AI 없이 바로 연다.
  const kind = !scan && (!chosen || chosen === 'vault') ? listKind(query) : '';
  if (kind) {
    unchoose();
    hideResponse(); // 실행 중인 AI 요청이 있으면 취소한다
    lightSkill('vault');
    return openList({ kind });
  }

  const skill = isMemo(query) ? 'memo' : scan ? 'scan' : chosen; // '메모:'는 AI 없이 바로 저장한다
  const { geminiKey } = await get('settings');
  if (!geminiKey && !isMemo(query)) return showKeyNotice();
  input.select(); // 바로 다음 질문을 칠 수 있게
  unchoose();
  const task = skill
    ? (signal, onSkill) => runAction(skill, query, signal, onSkill)
    : (signal, onSkill) => runCommand(query, signal, onSkill);
  runAi(task, { query });
}

export async function initSearch(options = {}) {
  aiOnly = Boolean(options.aiOnly);
  // 결과 카드를 띄우기 전(빠른 길 판별·설정 읽기)에 난 오류도 Enter가 무반응으로 끝나지 않게 카드와 콘솔에 남긴다.
  form.addEventListener('submit', (e) =>
    submit(e).catch((error) => {
      console.error('[VISOR] 명령 처리 실패:', error);
      flashError();
      showResponse(`명령을 처리하지 못했어요. ${error?.message ?? ''}`.trim(), { error: true });
    }),
  );
  initList();
  if (aiOnly) {
    mode = 'AI';
    return renderMode();
  }
  modeButton.addEventListener('click', toggleMode);
  input.addEventListener('keydown', (e) => {
    // Shift+Tab은 원래대로 두어 키보드로 빠져나갈 수 있게 한다.
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return;
    e.preventDefault();
    toggleMode();
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !e.isComposing && unchoose());
  // / 키: 입력 중이 아니면 검색 바로 커서를 옮긴다(새 탭 자동 포커스가 안 될 때).
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    input.focus();
  });
  mode = (await get('settings')).lastMode;
  renderMode();
  if (document.activeElement === document.body) input.focus(); // 새 탭: 바로 입력할 수 있게
}
