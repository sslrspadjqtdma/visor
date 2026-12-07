// 하루 리듬 배지: 시각이 지났는데 오늘 결과물이 없으면 '실행 대기'를 띄운다. 자동으로 실행하지 않는다.
import { get, onChange } from './storage.js';
import { runRoutine } from './search.js';
import { el, dateKey } from './utils.js';

const ROUTINES = [
  ['brief', 'Morning Brief'],
  ['plan', 'Plan Today'],
  ['close', 'Close the Day'],
];

const box = document.querySelector('#rhythm');
let times = {};
let docs = [];
let shown = null;

function render() {
  const now = new Date();
  const today = dateKey(now);
  const time = now.toTimeString().slice(0, 5);
  const due = ROUTINES.filter(
    ([name]) => time >= times[name] && !docs.some((d) => d.type === name && d.created.slice(0, 10) === today),
  );

  const state = due.map(([name]) => `${name} ${times[name]}`).join();
  if (state === shown) return;
  shown = state;
  box.hidden = !due.length;
  box.replaceChildren(
    ...due.map(([name, label]) =>
      el(
        'button',
        { type: 'button', className: 'badge', onclick: () => runRoutine(name) },
        el('span', { className: 'badge-name', textContent: label }),
        el('span', { className: 'hint', textContent: `${times[name]} 실행 대기` }),
      ),
    ),
  );
}

export async function initRhythm() {
  onChange('vault', (list) => {
    docs = list;
    render();
  });
  onChange('settings', (s) => {
    times = s.rhythm;
    render();
  });
  const [settings, list] = await Promise.all([get('settings'), get('vault')]);
  times = settings.rhythm;
  docs = list;
  render();
  setInterval(render, 5000);
  document.addEventListener('visibilitychange', () => !document.hidden && render());
}
