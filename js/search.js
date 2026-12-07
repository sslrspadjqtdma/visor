// F7 통합 검색 바: 입력창 하나에 AI CMD / GOOGLE 모드.
import { get, updateSettings } from './storage.js';
import { showResponse, hideResponse } from './response.js';

const form = document.querySelector('#search-form');
const input = document.querySelector('#search-input');
const modeButton = document.querySelector('#mode-button');

let mode = 'GOOGLE';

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

function showKeyNotice() {
  showResponse('설정에서 Gemini API 키를 입력하세요.', {
    actionLabel: '설정 열기',
    onClick: () => chrome.runtime.openOptionsPage(),
  });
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
  if (!geminiKey) showKeyNotice();
  else showResponse('AI 명령은 아직 준비 중이에요.'); // 2단계에서 스킬 라우터로 바꾼다.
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
