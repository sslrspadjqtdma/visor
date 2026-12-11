// 단축키 안내: HUD·미니 HUD에서 입력칸 밖에서 ?를 누르면 한 장으로 보여 준다. 다시 ?나 Esc로 닫는다.
// Alt+V는 사용자가 chrome://extensions/shortcuts에서 바꿨을 수 있어 실제 키를 읽어 쓴다.
import { el } from './utils.js';

const KEYS = [
  ['Alt+V', '떠 있는 VISOR 창 열기·닫기 (창을 넣을 수 없는 페이지에서는 사이드 패널)', 'action'],
  ['Alt+Shift+V', '입력칸에서 복사 기록 최근 5개 목록 (↑↓·Enter로 넣기)'],
  ['Alt+1 ~ Alt+9', 'COMMAND DECK 실행 (1 AI 명령 · 2 브리핑 · 3 Vault · 4 INBOX · 5 폰으로 · 6 탭 · 7 세션 · 8 PDF·QR · 9 주간 리포트, 메뉴 칸은 메뉴 열기)', 'hud'],
  ['Tab', '검색 ↔ AI CMD 전환', 'hud'],
  ['Esc', '카드·팝업·VISOR 창 닫기'],
  ['Alt+← / Alt+→', '카드 넘기기 (메모장·HUD·단어장·세션)', 'hud'],
  ['Alt+↓ / Alt+↑', 'HUD ↔ INBOX 페이지 (폰과 주고받은 것, Esc로도 돌아오기, 좌우 면에서는 안 됨)', 'hud'],
  ['빈 배경 왼쪽 끌기', '가로로 끌면 카드 넘기기, 세로로 끌면 HUD ↔ INBOX', 'hud'],
  ['?', '이 안내 열기·닫기 (입력칸 밖에서)'],
];

const isTyping = (target) => Boolean(target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));

// mini: 미니 HUD. 새 탭 HUD에서만 되는 키에는 그렇게 적는다.
export function initKeyHelp({ mini = false } = {}) {
  const list = el('dl', { className: 'key-list' });
  const close = el('button', { type: 'button', textContent: '닫기', onclick: () => dialog.close() });
  const dialog = el(
    'dialog',
    { className: 'key-help panel', 'aria-labelledby': 'key-help-title' },
    el('h2', { id: 'key-help-title', textContent: '단축키' }),
    list,
    el('p', { className: 'hint', textContent: '단축키는 chrome://extensions/shortcuts에서 바꿀 수 있어요(Alt+V).' }),
    el('div', { className: 'form-row' }, close),
  );
  document.body.append(dialog);

  async function render() {
    const commands = await chrome.commands.getAll().catch(() => []);
    const action = commands.find((c) => c.name === '_execute_action')?.shortcut;
    list.replaceChildren(
      ...KEYS.flatMap(([key, what, where]) => {
        const shown = where === 'action' ? action || '지정 안 됨' : key;
        const note = mini && where === 'hud' ? ' (새 탭 HUD에서)' : '';
        return [el('dt', {}, el('kbd', { textContent: shown })), el('dd', { textContent: what + note })];
      }),
    );
  }

  document.addEventListener('keydown', async (e) => {
    if (e.key !== '?' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || isTyping(e.composedPath()[0])) return;
    if (dialog.open) return dialog.close();
    if (document.querySelector('dialog[open]')) return; // 다른 창이 떠 있다
    e.preventDefault();
    await render();
    dialog.showModal();
  });
}
