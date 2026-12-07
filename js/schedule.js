// F9 PRIORITY FEED: 시간이 있으면 일정, 없으면 할 일.
import { get, update, onChange } from './storage.js';
import { el, dateKey } from './utils.js';

const IMMINENT_MS = 10 * 60 * 1000;

// ── 계산 (화면과 무관) ──────────────────────────────

const byWhen = (a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`);

function groupItems(items, now) {
  const today = dateKey(now);
  const timed = items.filter((i) => i.time).sort(byWhen);
  return {
    today: timed.filter((i) => i.date === today),
    later: timed.filter((i) => i.date > today),
    todo: items.filter((i) => !i.time).sort((a, b) => a.done - b.done || byWhen(a, b)),
    past: timed.filter((i) => i.date < today).reverse(),
  };
}

// 시작 10분 전부터 시작 시각까지
function isImminent(item, now) {
  if (!item.time || item.done) return false;
  const left = new Date(`${item.date}T${item.time}`) - now;
  return left >= 0 && left <= IMMINENT_MS;
}

// ── 저장 ────────────────────────────────────────────

export function addItem({ title, date, time }) {
  const item = { id: crypto.randomUUID(), title, date, time: time || null, done: false };
  return update('schedules', (list) => [...list, item]);
}

const setDone = (id, done) =>
  update('schedules', (list) => list.map((i) => (i.id === id ? { ...i, done } : i)));

const removeItem = (id) => update('schedules', (list) => list.filter((i) => i.id !== id));

// ── 화면 ────────────────────────────────────────────

const feed = document.querySelector('#feed');
const form = document.querySelector('#feed-form');
let items = [];
let pastOpen = false;
let today = dateKey();
let lastState = '';

const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

function whenLabel(item) {
  const day = item.date === today ? '' : shortDate(item.date);
  return [day, item.time].filter(Boolean).join(' ');
}

function row(item, now) {
  const check = el('input', {
    type: 'checkbox',
    id: `check-${item.id}`,
    checked: item.done,
    onchange: (e) => setDone(item.id, e.target.checked),
  });
  const remove = el('button', {
    type: 'button',
    className: 'icon-button',
    textContent: '✕',
    'aria-label': `${item.title} 삭제`,
    onclick: () => removeItem(item.id),
  });
  const classes = ['feed-item'];
  if (item.done) classes.push('done');
  if (isImminent(item, now)) classes.push('imminent');
  return el(
    'li',
    { className: classes.join(' ') },
    el(
      'label',
      {},
      check,
      el('span', { className: 'when', textContent: whenLabel(item) }),
      el('span', { className: 'title', textContent: item.title }),
    ),
    remove,
  );
}

function section(title, list, now) {
  return el('section', {}, el('h3', { textContent: title }), el('ul', {}, ...list.map((i) => row(i, now))));
}

// 시간이 흘러 화면이 달라져야 하는지 비교하는 값
const timeState = (now) =>
  [dateKey(now), ...items.filter((i) => isImminent(i, now)).map((i) => i.id)].join();

function render() {
  const now = new Date();
  today = dateKey(now);
  lastState = timeState(now);
  const focusedId = feed.contains(document.activeElement) ? document.activeElement.id : '';

  const groups = groupItems(items, now);
  const parts = [];
  if (groups.today.length) parts.push(section('오늘', groups.today, now));
  if (groups.later.length) parts.push(section('이후', groups.later, now));
  if (groups.todo.length) parts.push(section('할 일', groups.todo, now));
  if (groups.past.length) {
    parts.push(
      el(
        'details',
        { open: pastOpen, ontoggle: (e) => (pastOpen = e.target.open) },
        el('summary', { textContent: `지난 일정 ${groups.past.length}` }),
        el('ul', {}, ...groups.past.map((i) => row(i, now))),
      ),
    );
  }
  if (!parts.length) {
    parts.push(el('p', { className: 'empty', textContent: '일정이 없습니다. 아래에서 추가하세요.' }));
  }
  feed.replaceChildren(...parts);
  if (focusedId) document.getElementById(focusedId)?.focus();
}

function tick() {
  if (timeState(new Date()) === lastState) return;
  const before = today;
  render();
  // 자정이 지나면 입력 폼의 '오늘'도 함께 넘긴다.
  if (form.elements.date.value === before) form.elements.date.value = today;
}

// AI가 다 채우지 못한 일정을 입력 폼에 옮겨 직접 고치게 한다.
export function fillForm({ title, date, time }) {
  const f = form.elements;
  f.title.value = title;
  f.date.value = date;
  f.time.value = time ?? '';
  const next = !title ? f.title : !date ? f.date : f.time;
  next.focus();
}

async function submit(e) {
  e.preventDefault();
  const { title, date, time } = form.elements;
  title.value = title.value.trim(); // 공백만 있으면 required 안내가 뜬다
  if (!form.reportValidity()) return;
  const item = { title: title.value, date: date.value, time: time.value };
  form.reset(); // 저장을 기다리는 동안 Enter를 또 눌러도 두 번 들어가지 않는다
  date.value = dateKey();
  title.focus();
  await addItem(item);
}

export async function initSchedule() {
  form.elements.date.value = today;
  form.addEventListener('submit', submit);
  onChange('schedules', (list) => {
    items = list;
    render();
  });
  items = await get('schedules');
  render();
  setInterval(tick, 5000);
  document.addEventListener('visibilitychange', () => !document.hidden && tick());
}
