// F9 PRIORITY FEED: 시간이 있으면 일정, 없으면 할 일.
import { get, onChange } from './storage.js';
import { addItem, addedNotice, byWhen, removeItem, setDone } from './schedule-data.js';
import { el, dateKey, seoulTime } from './utils.js';

const IMMINENT_MS = 10 * 60 * 1000;
const NOTICE_MS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;
const UPCOMING_DAYS = 7;
const UPCOMING_MAX = 5; // 펼치기 전에 보여 줄 개수

// ── 계산 (화면과 무관) ──────────────────────────────

function groupItems(items, now) {
  const today = dateKey(now);
  const until = dateKey(new Date(now.getTime() + UPCOMING_DAYS * DAY_MS));
  const timed = items.filter((i) => i.time).sort(byWhen);
  return {
    today: timed.filter((i) => i.date === today),
    upcoming: timed.filter((i) => i.date > today && i.date <= until),
    later: timed.filter((i) => i.date > until),
    todo: items.filter((i) => !i.time).sort((a, b) => a.done - b.done || byWhen(a, b)),
    past: timed.filter((i) => i.date < today).reverse(),
  };
}

// 시작 10분 전부터 시작 시각까지
function isImminent(item, now) {
  if (!item.time || item.done) return false;
  const left = seoulTime(item.date, item.time) - now;
  return left >= 0 && left <= IMMINENT_MS;
}

// ── 화면 ────────────────────────────────────────────

const feed = document.querySelector('#feed');
const form = document.querySelector('#feed-form');
const notice = el('p', { className: 'hint', hidden: true });
notice.setAttribute('role', 'status');
let noticeTimer;
let items = [];
let hidePast = false; // 미니 HUD: 지난 일정을 보여 주지 않는다
let pastOpen = false;
let laterOpen = false;
let upcomingOpen = false; // UPCOMING을 모두 펼쳤는지
let today = dateKey();
let lastState = '';

const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

// 12월 10일 (목)
const dayFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' });

function whenLabel(item) {
  const day = item.date === today ? '' : shortDate(item.date);
  return [day, item.time].filter(Boolean).join(' ');
}

// 입력 폼 아래에 잠깐 보여 준다.
function say(text) {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.hidden = true), NOTICE_MS);
}

// 저장하지 못했으면 화면을 저장된 내용으로 되돌린다.
function failed(e) {
  console.error(e);
  render();
  say('저장하지 못했어요. 새로고침하고 다시 시도하세요.');
}

function row(item, now, when = whenLabel(item)) {
  const check = el('input', {
    type: 'checkbox',
    id: `check-${item.id}`,
    checked: item.done,
    onchange: (e) => setDone(item.id, e.target.checked).catch(failed),
  });
  const remove = el('button', {
    type: 'button',
    className: 'icon-button',
    textContent: '✕',
    'aria-label': `${item.title} 삭제`,
    onclick: () => removeItem(item.id).catch(failed),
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
      el('span', { className: 'when', textContent: when }),
      el('span', { className: 'title', textContent: item.title }),
    ),
    remove,
  );
}

function section(title, list, now) {
  return el('section', {}, el('h3', { textContent: title }), el('ul', {}, ...list.map((i) => row(i, now))));
}

// 내일부터 7일 안의 일정을 날짜별로 묶는다.
function upcomingSection(list, now) {
  const shown = upcomingOpen ? list : list.slice(0, UPCOMING_MAX);
  const days = [...new Set(shown.map((i) => i.date))].flatMap((date) => [
    el('h4', { textContent: dayFormat.format(seoulTime(date)) }),
    el('ul', {}, ...shown.filter((i) => i.date === date).map((i) => row(i, now, i.time))),
  ]);
  const toggle = el('button', {
    type: 'button',
    id: 'upcoming-more',
    textContent: upcomingOpen ? '접기' : `+${list.length - UPCOMING_MAX}개 더`,
    'aria-expanded': upcomingOpen,
    onclick: () => {
      upcomingOpen = !upcomingOpen;
      render();
    },
  });
  return el('section', {}, el('h3', { textContent: 'UPCOMING' }), ...days, ...(list.length > UPCOMING_MAX ? [toggle] : []));
}

// 접어 두는 목록
function folded(title, list, now, open, onOpen) {
  const rows = el('ul', {}, ...list.map((i) => row(i, now)));
  return el('details', { open, ontoggle: (e) => onOpen(e.target.open) }, el('summary', { textContent: `${title} ${list.length}` }), rows);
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
  const isEmpty = !groups.today.length && !groups.upcoming.length && !groups.later.length && !groups.todo.length;
  const todo = groups.todo.length ? [section('할 일', groups.todo, now)] : [];
  const upcoming = groups.upcoming.length ? [upcomingSection(groups.upcoming, now)] : [];
  const parts = groups.today.length
    ? [section('오늘', groups.today, now), ...todo, ...upcoming]
    : [...upcoming, ...todo]; // 오늘 일정이 없으면 다가오는 일정을 위로
  if (isEmpty) parts.push(el('p', { className: 'empty', textContent: form ? '일정이 없습니다. 아래에서 추가하세요.' : '일정 추가는 위 입력칸에 말해 주세요' }));
  if (groups.later.length) parts.push(folded('그 이후', groups.later, now, laterOpen, (open) => (laterOpen = open)));
  if (groups.past.length && !hidePast) parts.push(folded('지난 일정', groups.past, now, pastOpen, (open) => (pastOpen = open)));
  feed.replaceChildren(...parts);
  if (focusedId) document.getElementById(focusedId)?.focus();
}

function tick() {
  if (timeState(new Date()) === lastState) return;
  const before = today;
  render();
  // 자정이 지나면 입력 폼의 '오늘'도 함께 넘긴다.
  if (form && form.elements.date.value === before) form.elements.date.value = today;
}

// AI가 다 채우지 못한 일정을 입력 폼에 옮겨 직접 고치게 한다. 입력 폼이 없는 화면(미니 HUD)이면 false.
export function fillForm({ title, date, time }) {
  if (!form) return false;
  const f = form.elements;
  f.title.value = title;
  f.date.value = date;
  f.time.value = time ?? '';
  const next = !title ? f.title : !date ? f.date : f.time;
  next.focus();
  return true;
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
  try {
    if (!(await addItem(item))) say('같은 일정이 이미 있어요.');
    else if (item.date !== dateKey()) say(addedNotice(item));
  } catch (error) {
    fillForm(item);
    failed(error);
  }
}

export async function initSchedule(options = {}) {
  hidePast = Boolean(options.hidePast);
  // 미니 HUD에는 입력 폼이 없다(보기·완료 체크만, 추가는 명령창에 말한다).
  if (form) {
    form.elements.date.value = today;
    form.after(notice);
    form.addEventListener('submit', submit);
  } else feed.after(notice);
  onChange('schedules', (list) => {
    items = list;
    render();
  });
  items = await get('schedules');
  render();
  setInterval(tick, 5000);
  document.addEventListener('visibilitychange', () => !document.hidden && tick());
}
