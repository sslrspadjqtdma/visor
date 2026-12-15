// F8 커맨드 덱 v2: 3×3 버튼과 Alt+1~Alt+9. 한글 이름과 작은 영어, 실행 중에는 버튼이 빛난다.
// 메뉴가 있는 버튼은 아래로 작은 메뉴를 연다(▾ 또는 버튼 자체). 바깥을 누르거나 Esc면 닫는다.
// "직전 탭"은 새 탭을 열기 바로 전에 그 창에서 보던 웹페이지 탭(js/sessions.js viewedTab)이다.
import { focusCommand, runDeckAction, runDeckTask, runRoutine, savePdf } from './search.js';
import { openList } from './list-popup.js';
import { openInbox } from './inbox-face.js';
import { pickAndSend } from './send-phone-ui.js';
import { currentTab } from './sessions.js';
import { save as saveSession } from './session-view.js';
import { showFace } from './card-flip.js';
import { el, fitPopup } from './utils.js';

const ROUTINES = { brief: '아침 브리핑', plan: '오늘 계획', close: '하루 마감' };

// 시간대로 고르는 하루 리듬: ~11시 brief, 11~19시 plan, 19시~ close
export function routineNow(date = new Date()) {
  const hour = date.getHours();
  return hour < 11 ? 'brief' : hour < 19 ? 'plan' : 'close';
}

// 카드 넘김 중이거나 다른 면이면 HUD로 돌아온 뒤 연다.
function openInboxSoon() {
  if (openInbox() === false) setTimeout(openInbox, 520);
}

// skills: 이 버튼을 빛낼 스킬(js/hud.js lightSkill, js/search.js 고른 스킬 표시). menu만 있고 run이 없으면 누를 때 메뉴를 연다.
const DECK = [
  {
    name: 'AI 명령',
    en: 'COMMAND',
    skills: 'ask schedule open wiki remind recall memo fx weather feed price scan calc translate summarize history download read quota',
    run: () => focusCommand(),
    menu: [
      ['질문하기', () => focusCommand('ask')],
      ['일정·할 일 추가', () => focusCommand('schedule')],
      ['사이트 열기', () => focusCommand('open')],
    ],
  },
  {
    name: '브리핑',
    en: 'BRIEFING',
    skills: 'brief plan close',
    run: () => runRoutine(routineNow()),
    now: true,
    menu: Object.entries(ROUTINES).map(([name, label]) => [label, () => runRoutine(name)]),
  },
  { name: 'Vault', en: 'VAULT', skills: 'vault', run: () => openList({ kind: 'sessions' }) },
  { name: 'INBOX', en: 'INBOX', skills: 'inbox', run: openInboxSoon },
  {
    name: '폰으로',
    en: 'TO PHONE',
    skills: 'send',
    menu: [
      ['직전 탭 링크', () => runDeckAction('send', '', { what: 'link' })],
      ['파일 고르기', pickAndSend],
    ],
  },
  {
    name: '탭',
    en: 'TABS',
    skills: 'tab mute reopen split group',
    menu: [
      ['탭 찾기', () => focusCommand('tab')],
      ['중복 탭 닫기', () => runDeckAction('tab', '', { action: 'dedupe' })],
      ['오래된 탭', () => runDeckAction('tab', '', { action: 'idle' })],
      ['다른 탭 음소거', () => runDeckAction('mute', '다른 탭 음소거', { on: true })],
      ['음소거 풀기', () => runDeckAction('mute', '모든 탭 음소거 풀어줘', { target: 'all', on: false })],
    ],
  },
  {
    name: '세션',
    en: 'SESSION',
    skills: 'session',
    menu: [
      ['직전 탭 저장', () => runDeckTask('session', async () => saveSession('', await currentTab()))],
      ['세션 카드로', () => showFace(2)],
    ],
  },
  {
    name: 'PDF·QR',
    en: 'PDF · QR',
    skills: 'pdf qr',
    menu: [
      ['직전 탭 PDF로 저장', savePdf],
      ['직전 탭 QR 코드', () => runDeckAction('qr', 'QR')],
    ],
  },
  { name: '주간 리포트', en: 'WEEKLY', skills: 'weekly', run: () => runRoutine('weekly') },
];

let openMenu = null; // { cell, list }

function closeMenu() {
  if (!openMenu) return;
  openMenu.list.hidden = true;
  openMenu.toggle.setAttribute('aria-expanded', 'false');
  openMenu = null;
}

function showMenu(entry, { focus = false } = {}) {
  const was = openMenu?.list === entry.list;
  closeMenu();
  if (was) return;
  entry.list.hidden = false;
  fitPopup(entry.list, entry.cell); // 아래 줄(7~9)은 위로, 오른쪽 끝은 안쪽으로
  entry.toggle.setAttribute('aria-expanded', 'true');
  openMenu = entry;
  if (focus) entry.list.querySelector('button')?.focus();
}

// 실행하는 동안 버튼이 빛난다(.busy). 결과 카드가 뜨는 스킬은 끝날 때까지.
async function press(cell, run) {
  closeMenu();
  cell.classList.add('busy');
  try {
    await run();
  } catch (e) {
    console.warn('커맨드 덱:', e.message);
  } finally {
    cell.classList.remove('busy');
  }
}

function makeCell(item, i) {
  const number = i + 1;
  const main = el(
    'button',
    { type: 'button', className: 'deck-main', title: `${item.name} (Alt+${number})`, 'aria-label': `${item.name} (Alt+${number})` },
    el('small', { className: 'deck-no', textContent: number }),
    el('span', { className: 'deck-name', textContent: item.name }),
    el('span', { className: 'deck-en', textContent: item.en }),
  );
  const nowLine = item.now ? el('span', { className: 'deck-now' }) : null;
  if (nowLine) main.append(nowLine);
  main.dataset.skills = item.skills;
  const cell = el('div', { className: 'deck-cell' }, main);
  let entry = null;
  if (item.menu) {
    const list = el(
      'div',
      { className: 'deck-menu', role: 'menu', hidden: true, 'aria-label': `${item.name} 메뉴` },
      ...item.menu.map(([label, run]) => el('button', { type: 'button', role: 'menuitem', textContent: label, onclick: () => press(cell, run) })),
    );
    // 바로 실행하는 버튼은 ▾로, 메뉴만 있는 버튼은 버튼 자체로 연다.
    const toggle = item.run
      ? el('button', { type: 'button', className: 'deck-more', textContent: '▾', title: `${item.name} 직접 고르기`, 'aria-label': `${item.name} 직접 고르기` })
      : main;
    toggle.setAttribute('aria-haspopup', 'menu');
    toggle.setAttribute('aria-expanded', 'false');
    if (toggle !== main) cell.append(toggle);
    cell.append(list);
    entry = { cell, list, toggle };
    toggle.addEventListener('click', () => showMenu(entry));
    list.addEventListener('keydown', (e) => {
      const items = [...list.querySelectorAll('button')];
      const at = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    });
  }
  if (item.run) main.addEventListener('click', () => press(cell, item.run));
  // Alt+숫자: 바로 실행하는 버튼은 실행, 메뉴만 있는 버튼은 메뉴를 열고 첫 항목에 커서
  const trigger = () => (item.run ? press(cell, item.run) : showMenu(entry, { focus: true }));
  return { cell, trigger, nowLine };
}

// 브리핑 버튼 아래 "지금: ○○"를 시간에 맞춘다.
function renderNow(nowLine) {
  if (nowLine) nowLine.textContent = `지금: ${ROUTINES[routineNow()]}`;
}

export function initDeck() {
  const cells = DECK.map(makeCell);
  document.querySelector('#deck').replaceChildren(...cells.map((c) => c.cell));
  const nowLine = cells.find((c) => c.nowLine)?.nowLine;
  renderNow(nowLine);
  setInterval(() => renderNow(nowLine), 60_000);

  document.addEventListener('click', (e) => openMenu && !e.composedPath().includes(openMenu.cell) && closeMenu());
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !openMenu) return;
    const { toggle } = openMenu;
    closeMenu();
    toggle.focus();
    e.preventDefault(); // 카드 닫기·카드 넘김의 Esc로 넘기지 않는다
    e.stopImmediatePropagation();
  }, true);

  // 단축키로 누른 숫자는 뗄 때까지 입력창에 들어가지 않게 한다.
  // Alt를 먼저 떼고 숫자를 늦게 떼거나, 한글 입력기가 글자를 따로 넣어도 막는다.
  let held = '';
  document.addEventListener('keyup', (e) => e.code === held && (held = ''));
  window.addEventListener('blur', () => (held = ''));
  document.addEventListener('beforeinput', (e) => {
    if (held && e.data === held.at(-1)) e.preventDefault();
  });

  document.addEventListener('keydown', (e) => {
    if (held === e.code) {
      if (e.repeat) return e.preventDefault();
      held = ''; // 떼는 신호를 놓쳤다
    }
    if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.repeat) return;
    const cell = cells[Number(e.code.match(/^Digit([1-9])$/)?.[1]) - 1];
    if (!cell || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    held = e.code;
    cell.trigger();
  });
}
