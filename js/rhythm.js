// 하루 리듬 배지: 시각이 지났는데 오늘 실행하지 않았으면 '놓침 · 지금 실행', 실행했으면 '완료 HH:MM'을 띄운다.
// 놓친 Morning Brief만 크롬을 켠 뒤 한 번 자동으로 실행한다.
import { get, onChange } from './storage.js';
import { runRoutine } from './search.js';
import { isResponseOpen } from './response.js';
import { el, dateKey, timeKey } from './utils.js';

const ROUTINES = [
  ['brief', 'Morning Brief'],
  ['plan', 'Plan Today'],
  ['close', 'Close the Day'],
];

const box = document.querySelector('#rhythm');
let times = {};
let docs = [];
let runs = {}; // 마지막으로 실행한 시각(ms)
let shown = null;
let claiming = false;

// 오늘 실행한 시각 'HH:MM'. 실행하지 않았으면 ''.
function doneAt(name, today) {
  const times = docs.filter((d) => d.type === name).map((d) => Date.parse(d.created));
  const last = Math.max(0, ...[...times, runs[name]].filter((at) => at && dateKey(new Date(at)) === today));
  return last ? timeKey(new Date(last)) : '';
}

// 서비스 워커가 크롬을 켤 때 남긴 표시를 탭 하나만 가져가 실행한다.
async function autoBrief() {
  if (claiming || document.hidden || isResponseOpen()) return;
  claiming = true;
  try {
    if (!(await get('settings')).geminiKey) return;
    const mine = await navigator.locks.request('visor:autoBrief', async () => {
      const { autoBrief } = await chrome.storage.session.get('autoBrief');
      if (autoBrief) await chrome.storage.session.remove('autoBrief');
      return Boolean(autoBrief);
    });
    if (mine) await runRoutine('brief');
  } finally {
    claiming = false;
  }
}

function render() {
  const now = new Date();
  const today = dateKey(now);
  const time = timeKey(now);
  const badges = ROUTINES.map(([name, label]) => ({ name, label, done: doneAt(name, today) })).filter(
    ({ name, done }) => done || time >= times[name],
  );
  if (badges.some(({ name, done }) => name === 'brief' && !done)) autoBrief();

  const state = badges.map(({ name, done }) => `${name} ${times[name]} ${done}`).join();
  if (state === shown) return;
  shown = state;
  box.hidden = !badges.length;
  box.replaceChildren(
    ...badges.map(({ name, label, done }) =>
      el(
        done ? 'div' : 'button',
        done ? { className: 'badge done' } : { type: 'button', className: 'badge', title: `${times[name]} 예정`, onclick: () => runRoutine(name) },
        el('span', { className: 'badge-name', textContent: label }),
        el('span', { className: 'hint', textContent: done ? `완료 ${done}` : '놓침 · 지금 실행' }),
      ),
    ),
  );
}

export async function initRhythm() {
  onChange('vault', (list) => {
    docs = list;
    render();
  });
  onChange('rhythmRuns', (value) => {
    runs = value;
    render();
  });
  onChange('settings', (s) => {
    times = s.rhythm;
    render();
  });
  chrome.runtime.sendMessage({ type: 'syncRhythm' }).catch(() => {}); // 새 탭을 열 때마다 알람을 다시 맞춘다
  const [settings, list, saved] = await Promise.all([get('settings'), get('vault'), get('rhythmRuns')]);
  runs = saved;
  times = settings.rhythm;
  docs = list;
  render();
  chrome.runtime.onMessage.addListener(({ type }) => void (type === 'rhythmDue' && render()));
  setInterval(render, 5000);
  document.addEventListener('visibilitychange', () => !document.hidden && render());
}
