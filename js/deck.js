// F8 커맨드 덱: 스킬 버튼 7개와 Alt+1~Alt+7.
import { focusSkill, runRoutine } from './search.js';
import { el } from './utils.js';
import { lightSkill } from './hud.js';

// 입력이 필요한 스킬은 AI CMD 입력창으로 커서를 옮기고, 나머지는 바로 실행한다.
const DECK = [
  { skill: 'ask', label: 'ask', name: '질문하기', run: focusSkill },
  { skill: 'schedule', label: 'sched', name: '일정·할 일 추가', run: focusSkill },
  { skill: 'brief', label: 'brief', name: '아침 브리핑', run: runRoutine },
  { skill: 'plan', label: 'plan', name: '오늘 계획', run: runRoutine },
  { skill: 'close', label: 'close', name: '하루 마감', run: runRoutine },
  { skill: 'open', label: 'open', name: '사이트 열기', run: focusSkill },
  { skill: 'vault', label: 'vault', name: '저장한 문서 찾기', run: focusSkill },
];

// 클릭·Alt+숫자로 누르면 바로 빛낸다. 실행하는 스킬은 실행할 때 한 번 더 빛난다.
function press(skill, run) {
  lightSkill(skill);
  run(skill);
}

export function initDeck() {
  const buttons = DECK.map(({ skill, label, name, run }, i) => {
    const button = el(
      'button',
      { type: 'button', title: `${name} (Alt+${i + 1})`, 'aria-label': name, onclick: () => press(skill, run) },
      el('small', { textContent: i + 1 }),
      label,
    );
    button.dataset.skill = skill;
    return button;
  });
  document.querySelector('#deck').replaceChildren(...buttons);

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
    const item = DECK[Number(e.code.match(/^Digit([1-7])$/)?.[1]) - 1];
    if (!item || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    held = e.code;
    press(item.skill, item.run);
  });
}
