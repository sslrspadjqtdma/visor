// F7 통합 검색 바: 입력창 하나에 AI CMD / GOOGLE 모드.
import { get, updateSettings } from './storage.js';
import { showResponse, hideResponse } from './response.js';
import { runCommand } from './actions.js';
import { saveDoc } from './vault.js';

const form = document.querySelector('#search-form');
const input = document.querySelector('#search-input');
const modeButton = document.querySelector('#mode-button');

let mode = 'GOOGLE';
let running = null; // 실행 중인 AI 요청

function renderMode() {
  const ai = mode === 'AI';
  modeButton.textContent = ai ? 'AI CMD' : 'GOOGLE';
  modeButton.classList.toggle('ai', ai);
  input.placeholder = ai ? 'AI에게 명령하거나 질문하기 · Tab으로 전환' : '검색어 입력 · Tab으로 전환';
}

async function toggleMode() {
  mode = mode === 'AI' ? 'GOOGLE' : 'AI';
  renderMode();
  input.focus();
  hideResponse();
  updateSettings({ lastMode: mode });
  if (mode === 'AI') {
    const { geminiKey } = await get('settings');
    if (!geminiKey && mode === 'AI') showKeyNotice();
  }
}

function showKeyNotice(message = '설정에서 Gemini API 키를 입력하세요.', error = false) {
  showResponse(message, {
    error,
    actionLabel: '설정 열기',
    onClick: () => chrome.runtime.openOptionsPage(),
  });
}

// AI 명령 실행. 카드를 닫거나 새로 물으면 이전 요청은 취소한다.
async function runAi(query) {
  running?.abort();
  const controller = new AbortController();
  running = controller;
  showResponse('생각하는 중…', { loading: true, onClose: () => controller.abort() });
  try {
    const { message, error, doc } = await runCommand(query, controller.signal);
    if (controller.signal.aborted) return;
    const save = doc && { actionLabel: 'Vault에 저장', doneLabel: '저장됨', onClick: () => saveDoc(doc) };
    showResponse(message, { error, ...save });
  } catch (e) {
    if (controller.signal.aborted) return;
    if (e.kind === 'key') showKeyNotice(e.message, true);
    else if (e.kind === 'retry') {
      showResponse(e.message, { error: true, actionLabel: '다시 시도', onClick: () => runAi(query) });
    } else if (e.kind) showResponse(e.message, { error: true });
    else {
      console.error(e);
      showResponse('명령을 실행하지 못했어요.', { error: true });
    }
  }
}

async function submit(e) {
  e.preventDefault();
  const query = input.value.trim();
  if (!query) return;

  if (mode === 'GOOGLE') {
    // 검색 주소를 직접 만들지 않고 크롬의 기본 검색엔진을 따른다.
    try {
      await chrome.search.query({ text: query, disposition: 'CURRENT_TAB' });
    } catch {
      showResponse('검색을 열지 못했어요. 다시 시도하세요.', { error: true });
    }
    return;
  }

  const { geminiKey } = await get('settings');
  if (!geminiKey) return showKeyNotice();
  input.select(); // 바로 다음 질문을 칠 수 있게
  runAi(query);
}

export async function initSearch() {
  form.addEventListener('submit', submit);
  modeButton.addEventListener('click', toggleMode);
  input.addEventListener('keydown', (e) => {
    // Shift+Tab은 원래대로 두어 키보드로 빠져나갈 수 있게 한다.
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return;
    e.preventDefault();
    toggleMode();
  });
  mode = (await get('settings')).lastMode;
  renderMode();
}
