// 일정 문장의 날짜·시간 말("다음 주 월요일 2시")을 서울 기준 날짜와 시각으로 바꾼다. AI에게 계산을 맡기지 않는다.
import { dateKey, timeKey } from './utils.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK = '월화수목금토일';
const NUMBERS = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12 };
const DAYS = { 하루: 1, 이틀: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6, 일주일: 7, 열흘: 10, 보름: 15 };
const pad = (n) => String(n).padStart(2, '0');

// ── 날짜 계산 ── 날짜는 'YYYY-MM-DD' 글자로만 다룬다.

// 너무 먼 날이면 ''
export function addDays(date, n) {
  const at = new Date(Date.parse(`${date}T00:00Z`) + n * DAY_MS);
  return Math.abs(n) < 4000 ? at.toISOString().slice(0, 10) : '';
}

const weekday = (date) => (new Date(`${date}T00:00Z`).getUTCDay() + 6) % 7; // 월요일이 0

// 2월 30일처럼 없는 날이면 ''
function ymd(y, m, d) {
  const date = `${y}-${pad(m)}-${pad(d)}`;
  const at = Date.parse(`${date}T00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === date ? date : '';
}

// n달 뒤의 [연, 월]
const monthAfter = (y, m, n) => [y + Math.floor((m - 1 + n) / 12), ((m - 1 + n) % 12) + 1];

const DAY_NAME = `([${WEEK}])(?:요일|욜|(?![가-힣]))`;

// [모양, 계산(찾은 것, 오늘)]. 위에서부터 처음 맞는 것을 쓴다. 정할 수 없으면 ''를 돌려준다.
const DATE_RULES = [
  [/(\d{4})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})일?/, ([, y, m, d]) => ymd(y, m, d)],
  [/(?:(올해|내년)\s*)?(\d{1,2})\s*(?:월\s*(\d{1,2})\s*일|\/\s*(\d{1,2}))/, ([, word, m, d1, d2], today) => {
    const year = Number(today.slice(0, 4));
    if (word === '내년') return ymd(year + 1, m, d1 ?? d2);
    const date = ymd(year, m, d1 ?? d2);
    if (word) return date;
    return date >= today ? date : ymd(year + 1, m, d1 ?? d2); // 지난 날이면(2월 29일처럼 올해 없는 날도) 내년
  }],
  [/(이번|다음|다다음)\s*달\s*(\d{1,2})\s*일/, ([, word, d], today) => {
    const [y, m] = today.split('-').map(Number);
    return ymd(...monthAfter(y, m, { 이번: 0, 다음: 1, 다다음: 2 }[word]), d);
  }],
  [new RegExp(`(\\d+)\\s*주일?\\s*(?:뒤|후)\\s*(?:${DAY_NAME})?`), ([, n, day], today) =>
    day ? addDays(today, n * 7 - weekday(today) + WEEK.indexOf(day)) : addDays(today, n * 7)],
  [/(\d+)\s*(?:일|밤)\s*(?:뒤|후|있다가)/, ([, n], today) => addDays(today, Number(n))],
  [new RegExp(`(${Object.keys(DAYS).join('|')})\\s*(?:뒤|후|있다가)`), ([, word], today) => addDays(today, DAYS[word])],
  [/(\d+)\s*(?:달|개월)\s*(?:뒤|후)/, ([, n], today) => {
    const [y, m, d] = today.split('-').map(Number);
    return ymd(...monthAfter(y, m, Number(n)), d);
  }],
  [new RegExp(`(이번|금|다음|차|담|다다음)\\s*주\\s*(?:${DAY_NAME}|(말))`), ([, word, day, end], today) => {
    const week = { 이번: 0, 금: 0, 다음: 1, 차: 1, 담: 1, 다다음: 2 }[word];
    return addDays(today, week * 7 - weekday(today) + (end ? 5 : WEEK.indexOf(day)));
  }],
  [/내일\s*모레|모레/, (m, today) => addDays(today, 2)],
  [/글피/, (m, today) => addDays(today, 3)],
  [/내일|낼|명일/, (m, today) => addDays(today, 1)],
  [/오늘|금일/, (m, today) => today],
  [new RegExp(`(오는|돌아오는|다음)?\\s*([${WEEK}])(?:요일|욜)`), ([, next, day], today) => {
    const left = (WEEK.indexOf(day) - weekday(today) + 7) % 7;
    return addDays(today, left || (next ? 7 : 0));
  }],
  [/주말/, (m, today) => addDays(today, weekday(today) < 5 ? 5 - weekday(today) : 0)],
  [/(\d{1,2})\s*일(?!\s*[차간동])/, ([, d], today) => {
    const [y, m] = today.split('-').map(Number);
    for (const n of [0, 1, 2]) {
      const date = ymd(...monthAfter(y, m, n), d);
      if (date >= today) return date;
    }
    return '';
  }],
];

// 날짜 말이지만 하루로 정할 수 없는 것
const VAGUE_DATE = /이번\s*주|금주|다음\s*주|담주|차주|지난|어제|그저께|이번\s*달|다음\s*달|내년|월말|연말|월초|연초|\d+\s*월|언젠가|조만간|나중|매일|매주|매달|매월/;

// 날짜·시간에 붙는 말. 이것을 빼고도 글자가 남으면 알아듣지 못한 날짜('크리스마스')로 본다.
const EXTRAS = /에는|에서|에|까지|부터|쯤|무렵|경|정각|정오|자정|이전|전|안으로|안|이후|날|당일|오는|돌아오는|[월화수목금토일](?:요일|욜)|([월화수목금토일])|오전|오후|새벽|아침|점심|낮|저녁|밤|이따가?/g;

// ── 시간 계산 ──

const HALVES = '오전|오후|새벽|아침|점심|낮|저녁|밤';
const TIME = new RegExp(`(?:(${HALVES})\\s*(?:에\\s*)?)?(?:(\\d{1,2}):(\\d{2})|(\\d{1,2})\\s*시(?!간)\\s*(?:(\\d{1,2})\\s*분|(반))?)`);
const VAGUE_TIME = new RegExp(`${HALVES}|이따|쯤|무렵`);

// → { time, days: 다음 날로 넘어간 날 수, guessed: 오전·오후를 짐작했는지 }. 없는 시각이면 null.
function readTime([, half, colonHour, colonMinute, hour, minute, 반]) {
  let h = Number(colonHour ?? hour);
  const m = Number(colonMinute ?? minute ?? (반 ? 30 : 0));
  if (h > 24 || m > 59 || (h === 24 && m)) return null;
  const is24 = h === 0 || h > 12 || (!half && /^0\d/.test(colonHour ?? ''));
  if (is24) return { time: `${pad(h % 24)}:${pad(m)}`, days: h === 24 ? 1 : 0, guessed: false };
  let days = 0;
  let pm;
  if (!half) pm = h <= 7 || h === 12; // 1~7시는 오후, 8~11시는 오전, 12시는 정오
  else if (half === '밤' && (h === 12 || h <= 4)) [pm, days] = [false, 1]; // 밤 12시, 밤 1시는 다음 날 새벽
  else if (half === '낮' || half === '점심') pm = h === 12 || h < 10;
  else pm = ['오후', '저녁', '밤'].includes(half);
  h = (h % 12) + (pm ? 12 : 0);
  return { time: `${pad(h)}:${pad(m)}`, days, guessed: !half && h !== 12 };
}

// '세 시' → '3시', '두 시간' → '2시간'
const toDigits = (text) =>
  text
    .replace(/반\s*시간/g, '30분')
    .replace(new RegExp(`(^|[^가-힣])(${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join('|')})\\s*(시|주|달)`, 'g'), (all, head, word, unit) => `${head}${NUMBERS[word]}${unit}`);

// 날짜·시간 말 → { date, time, guessed } 또는 { date, time, fail: 'date' | 'time', reason }
// 날짜 말이 없으면 오늘, 시간 말이 없으면 time은 null이다.
export function readWhen(phrase, now = new Date()) {
  let text = toDigits(String(phrase ?? '').replace(/\s+/g, ' ').trim());
  const today = dateKey(now);

  // 30분 뒤, 1시간 반 후
  const later = text.match(/(?:(\d+)\s*시간\s*(반)?\s*(?:(\d+)\s*분)?|(\d+)\s*분)\s*(?:뒤|후|있다가)/);
  if (later) {
    const minutes = Number(later[1] ?? 0) * 60 + (later[2] ? 30 : 0) + Number(later[3] ?? later[4] ?? 0);
    const at = new Date(now.getTime() + minutes * 60000);
    if (Number.isNaN(at.getTime())) return { date: '', time: null, fail: 'date', reason: phrase };
    return { date: dateKey(at), time: timeKey(at), guessed: false };
  }

  let date = today;
  let fail = '';
  const [rule, found] = DATE_RULES.map((r) => [r, text.match(r[0])]).find(([, m]) => m) ?? [];
  if (rule) {
    date = rule[1](found, today);
    text = text.replace(found[0], ' ');
    if (!date || date < today) fail = 'date'; // 없는 날이거나 이미 지난 날
  } else if (VAGUE_DATE.test(text)) [date, fail] = ['', 'date'];
  if (/매일|매주|매달|매월/.test(text)) [date, fail] = ['', 'date']; // 되풀이는 넣을 수 없다

  let time = null;
  let guessed = false;
  let days = 0;
  const clock = text.match(TIME);
  if (clock) {
    const read = readTime(clock);
    if (read) ({ time, days, guessed } = read);
    else fail ||= 'time';
  } else if (/정오/.test(text)) time = '12:00';
  else if (/자정/.test(text)) [time, days] = ['00:00', date === today ? 1 : 0]; // 오늘 자정은 오늘 밤 12시
  else if (VAGUE_TIME.test(text)) fail ||= 'time';

  const rest = text.replace(new RegExp(TIME, 'g'), ' ').replace(EXTRAS, '');
  if (!fail && /[가-힣a-z0-9]/i.test(rest)) fail = 'date';

  if (date && days) date = addDays(date, days);
  return fail ? { date: fail === 'date' ? '' : date, time, fail, reason: phrase } : { date, time, guessed };
}

// 15:30 → 오후 3시 30분
export function spokenTime(time) {
  const [h, m] = time.split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
}

// 오전 ↔ 오후
export function flipTime(time) {
  const h = (Number(time.slice(0, 2)) + 12) % 24;
  return `${pad(h)}${time.slice(2)}`;
}
