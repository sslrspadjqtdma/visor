// 일상 명령: 지출 기록·합계, D-day, 다음 공휴일, 택배 조회 링크, 타이머, 비밀번호 만들기, 글자 수 세기.
// 모두 AI 0회. 라우터 전에 코드로 고른다(새 탭 AI CMD·미니 HUD는 js/daily-hud.js, 텔레그램 봇은 visor-worker/src/daily.js).
// 이 파일은 화면·저장소를 쓰지 않는다. 저장·찾기는 io로 받는다. 날짜는 모두 서울 기준.
import { dateKey, timeKey } from './utils.js';
import { addDays } from './when.js';
import { LAST_HOLIDAY_YEAR, holidayNamed, upcomingHolidays } from './holidays.js';

export const HUD_ONLY = new Set(['password', 'count']); // 폰으로 보내지 않는다(비밀번호는 전송 금지)
const MAX_TIMER_S = 24 * 3600;

// ── 날짜 ──

const WEEK = '일월화수목금토';
const weekday = (date) => WEEK[new Date(`${date}T00:00Z`).getUTCDay()];
export const dayLabel = (date) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 (${weekday(date)})`;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00Z`) - Date.parse(`${from}T00:00Z`)) / 86400000);
const pad = (n) => String(n).padStart(2, '0');
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00Z`)) && new Date(`${d}T00:00Z`).toISOString().slice(0, 10) === d;

// 문장 속 날짜 하나 → YYYY-MM-DD. 연도가 없고 이미 지났으면 future면 내년.
function readDate(text, today, { future = false } = {}) {
  let m = text.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?/);
  if (m) {
    const d = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    return isDay(d) ? d : '';
  }
  m = text.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일|(?:^|\s)(\d{1,2})\s*[/.]\s*(\d{1,2})(?=\s|$|까지|에)/);
  if (m) {
    const [mm, dd] = m[1] ? [m[1], m[2]] : [m[3], m[4]];
    let d = `${today.slice(0, 4)}-${pad(mm)}-${pad(dd)}`;
    if (!isDay(d)) return '';
    if (future && d < today) d = `${Number(today.slice(0, 4)) + 1}${d.slice(4)}`;
    return d;
  }
  if (/그저께|그제/.test(text)) return addDays(today, -2);
  if (/어제/.test(text)) return addDays(today, -1);
  if (/모레/.test(text)) return addDays(today, 2);
  if (/내일/.test(text)) return addDays(today, 1);
  if (/오늘/.test(text)) return today;
  return '';
}
const DATE_WORDS = /\d{4}\s*[-./년]\s*\d{1,2}\s*[-./월]\s*\d{1,2}\s*일?|\d{1,2}\s*월\s*\d{1,2}\s*일|(?:^|\s)\d{1,2}\s*[/.]\s*\d{1,2}(?=\s|$)|그저께|그제|어제|오늘/g;

// 이번 주(월~일)·지난주·이번 달·지난달·오늘·어제. 말하지 않았으면 이번 달.
function readRange(text, today) {
  const monday = addDays(today, -((new Date(`${today}T00:00Z`).getUTCDay() + 6) % 7));
  const first = `${today.slice(0, 7)}-01`;
  const prevFirst = `${addDays(first, -1).slice(0, 7)}-01`;
  if (/오늘/.test(text)) return { from: today, to: today, label: '오늘' };
  if (/어제/.test(text)) return { from: addDays(today, -1), to: addDays(today, -1), label: '어제' };
  if (/지난\s*주|저번\s*주/.test(text)) return { from: addDays(monday, -7), to: addDays(monday, -1), label: '지난주' };
  if (/이번\s*주|금주|일주일/.test(text)) return { from: monday, to: today, label: '이번 주' };
  if (/지난\s*달|저번\s*달/.test(text)) return { from: prevFirst, to: addDays(first, -1), label: '지난달' };
  return { from: first, to: today, label: '이번 달' };
}

// ── 금액 ── "9000원", "12,000원", "1만2천원", "3만 원", "4.5만원" → 원. 없으면 0
export function readWon(text) {
  const m = text.match(/((?:\d[\d,]*(?:\.\d+)?\s*(?:만|천|백)?\s*)+)원/) ?? text.match(/(?:^|\s)(\d[\d,]{2,})(?=\s|$)/);
  if (!m) return { won: 0, raw: '' };
  let won = 0;
  for (const [, num, unit] of m[1].matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(만|천|백)?/g)) won += Number(num.replace(/,/g, '')) * ({ 만: 10000, 천: 1000, 백: 100 }[unit] ?? 1);
  return { won: Math.round(won), raw: m[0] };
}
export const wonText = (n) => `${Number(n).toLocaleString('ko-KR')}원`;

// ── 택배 ── 택배사별 조회 주소({n}: 송장번호 숫자만)
export const CARRIERS = [
  { id: 'cj', name: 'CJ대한통운', words: /cj|씨제이|대한통운/i, url: 'https://trace.cjlogistics.com/next/tracking.html?wblNo={n}' },
  { id: 'epost', name: '우체국택배', words: /우체국|우편/, url: 'https://service.epost.go.kr/trace.RetrieveDomRigiTraceList.comm?sid1={n}' },
  { id: 'hanjin', name: '한진택배', words: /한진/, url: 'https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2={n}' },
  { id: 'lotte', name: '롯데택배', words: /롯데/, url: 'https://www.lotteglogis.com/home/reservation/tracking/linkView?InvNo={n}' },
  { id: 'logen', name: '로젠택배', words: /로젠/, url: 'https://www.ilogen.com/web/personal/trace/{n}' },
];

// ── 비밀번호·글자 수 (HUD만) ──
const PW_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+?';

// crypto.getRandomValues로 고르게 뽑는다(나머지 치우침 없이). 영문 대·소문자·숫자·기호가 하나씩은 들어가게 한다.
export function makePassword(length) {
  const n = Math.min(64, Math.max(8, Number(length) || 16));
  const limit = 256 - (256 % PW_CHARS.length);
  const pick = () => {
    const buf = new Uint8Array(1);
    do crypto.getRandomValues(buf);
    while (buf[0] >= limit);
    return PW_CHARS[buf[0] % PW_CHARS.length];
  };
  for (;;) {
    const pw = Array.from({ length: n }, pick).join('');
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z\d]/.test(pw)) return pw;
  }
}

export function countText(text) {
  const all = [...text].length;
  const noSpace = [...text.replace(/\s/g, '')].length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const lines = text ? text.split(/\r?\n/).length : 0;
  return { all, noSpace, words, lines };
}

// ── 문장 고르기 ── → { kind, ... } 또는 null
export function readDaily(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 300) return null;
  if (/^지출\s/.test(t) && readWon(t).won > 0) return { kind: 'expenseAdd' };
  if (/(?:얼마|몇\s*원)\s*(?:썼|쓴|나갔|지출)|지출\s*(?:합계|얼마|내역|정리|총액|보여)|(?:쓴|지출한)\s*돈|^지출$/.test(t)) return { kind: 'expenseSum' };
  if (/다음\s*공휴일|공휴일\s*(?:언제|뭐|알려|며칠|목록)|(?:다음|남은)\s*(?:빨간\s*날|휴일)|빨간\s*날\s*언제/.test(t)) return { kind: 'holiday' };
  if (/까지\s*(?:며칠|몇\s*일|디데이|d-?day)|(?:디데이|d-?day)\s*\S/i.test(t)) return { kind: 'dday' };
  if (/택배|송장|운송장/.test(t) && /\d[\d-]{8,16}\d/.test(t)) return { kind: 'parcel' };
  if (/타이머/.test(t) && /\d+\s*(?:시간|분|초)/.test(t)) return { kind: 'timer' };
  if (/비밀번호|패스워드|password/i.test(t) && /만들|생성|추천|뽑아|랜덤/.test(t)) return { kind: 'password' };
  if (/글자\s*수|몇\s*글자|문자\s*수|글자\s*세/.test(t) && !/메모|일정/.test(t)) return { kind: 'count' };
  return null;
}

// ── 실행 ── io: { addExpense(item) → item, listExpenses(from, to) → [{ title, amount, date }], findSchedule(name, today) → { title, date } | null,
// addTimer({ title, at, seconds }) → { id } } (HUD는 password·count를 daily-hud.js가 따로 한다)
// → { text, links: [{ label, url }], timer, undo }
export async function runDaily(text, io, now = new Date()) {
  const cmd = readDaily(text);
  if (!cmd) return null;
  const today = dateKey(now);
  return RUN[cmd.kind](text.trim(), io, { now, today });
}

const RUN = {
  async expenseAdd(text, io, { today }) {
    const { won, raw } = readWon(text);
    const date = readDate(text, today) || today;
    const title =
      text
        .replace(/^지출\s+/, '')
        .replace(raw, ' ')
        .replace(DATE_WORDS, ' ')
        .replace(/\s*(?:에|으로|로)?\s*(?:썼어|썼다|씀|지출|기록|해줘|해\s*줘|추가)[\s\S]*$/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40) || '기타';
    if (won > 100000000) return { text: '금액이 너무 커요. 1억 원 아래로 적어 주세요.', error: true };
    const item = await io.addExpense({ id: crypto.randomUUID(), title, amount: won, date });
    return { text: `${dayLabel(date)} ${title} ${wonText(won)} 지출을 기록했어요.`, undo: item?.id };
  },

  async expenseSum(text, io, { today }) {
    const range = readRange(text, today);
    const list = await io.listExpenses(range.from, range.to);
    const span = range.from === range.to ? dayLabel(range.from) : `${dayLabel(range.from)}~${dayLabel(range.to)}`;
    if (!list.length) return { text: `${range.label}(${span}) 기록한 지출이 없어요. "지출 커피 4500원"처럼 적어 주세요.` };
    const total = list.reduce((s, e) => s + e.amount, 0);
    const by = new Map();
    for (const e of list) by.set(e.title, (by.get(e.title) ?? 0) + e.amount);
    const rows = [...by].sort((a, b) => b[1] - a[1]);
    const lines = rows.slice(0, 10).map(([name, sum]) => `- ${name} ${wonText(sum)}`);
    const more = rows.length > 10 ? [`- 그 밖 ${rows.length - 10}개 항목 ${wonText(rows.slice(10).reduce((s, r) => s + r[1], 0))}`] : [];
    return { text: [`${range.label}(${span}) ${wonText(total)} 썼어요. (${list.length}건)`, ...lines, ...more].join('\n') };
  },

  async dday(text, io, { today }) {
    const name = (text.match(/(.+?)\s*까지\s*(?:며칠|몇\s*일|디데이|d-?day)/i)?.[1] ?? text.replace(/^.*?(?:디데이|d-?day)\s*/i, ''))
      .replace(/^(?:오늘부터|지금부터)\s*/, '')
      .trim();
    let date = readDate(name, today, { future: true });
    let label = date ? dayLabel(date) : '';
    if (!date) {
      const holiday = holidayNamed(name, today);
      const found = holiday ? null : await io.findSchedule(name, today);
      const hit = holiday ?? found;
      if (!hit) return { text: `'${name}' 날짜를 찾지 못했어요. "12월 25일까지 며칠"이나 일정 제목으로 물어봐 주세요.`, error: true };
      date = hit.date;
      label = `${holiday ? holiday.name : found.title} ${dayLabel(date)}`;
    }
    const left = daysBetween(today, date);
    const tag = left === 0 ? 'D-Day' : left > 0 ? `D-${left}` : `D+${-left}`;
    const said = left === 0 ? '오늘이에요' : left > 0 ? `${left}일 남았어요` : `${-left}일 지났어요`;
    return { text: `${label}까지 ${said}. (${tag})` };
  },

  async holiday(text, io, { today }) {
    const next = upcomingHolidays(today);
    if (!next.length) return { text: `공휴일 표는 ${LAST_HOLIDAY_YEAR}년까지만 들어 있어요.` };
    // 이어진 날은 한 줄로(설·추석 연휴, 대체공휴일)
    const groups = [];
    for (const h of next) {
      const last = groups.at(-1);
      if (last && daysBetween(last.at(-1).date, h.date) === 1) last.push(h);
      else groups.push([h]);
      if (groups.length > 3) break;
    }
    const line = (g) => {
      const main = g.find((h) => !/연휴|대체/.test(h.name)) ?? g[0];
      const when = g.length > 1 ? `${dayLabel(g[0].date)}~${dayLabel(g.at(-1).date)} ${g.length}일` : dayLabel(g[0].date);
      const left = daysBetween(today, g[0].date);
      return `${main.name} ${when} · ${left === 0 ? '오늘' : `${left}일 뒤`}`;
    };
    const [first, ...rest] = groups.slice(0, 3);
    return { text: [`다음 공휴일: ${line(first)}`, ...rest.map((g) => `- 그다음: ${line(g)}`)].join('\n') };
  },

  async parcel(text) {
    const number = (text.match(/\d[\d-]{8,16}\d/)?.[0] ?? '').replace(/-/g, '');
    if (number.length < 9 || number.length > 15) return { text: '송장번호(숫자 10~14자리)를 함께 보내 주세요.', error: true };
    const named = CARRIERS.filter((c) => c.words.test(text));
    const list = named.length ? named : CARRIERS;
    const links = list.map((c) => ({ label: c.name, url: c.url.replace('{n}', number) }));
    const head = named.length ? `${named[0].name} ${number} 조회 링크예요.` : `택배사를 말하지 않아 5곳 조회 링크를 드려요. (${number})`;
    return { text: head, links };
  },

  async timer(text, io, { now }) {
    let seconds = 0;
    for (const [, n, unit] of text.matchAll(/(\d+)\s*(시간|분|초)/g)) seconds += Number(n) * { 시간: 3600, 분: 60, 초: 1 }[unit];
    if (seconds < 1 || seconds > MAX_TIMER_S) return { text: '타이머는 1초부터 24시간까지 맞출 수 있어요.', error: true };
    const label =
      text
        .replace(/(\d+)\s*(시간|분|초)/g, ' ')
        .replace(/타이머/g, ' ')
        .replace(/(?:맞춰|맞춰줘|해줘|해\s*줘|시작|켜줘|돌려줘|부탁)[\s\S]*$/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 30) || '타이머';
    const at = now.getTime() + seconds * 1000;
    const timer = await io.addTimer({ title: label === '타이머' ? '타이머' : `${label} 타이머`, at, seconds });
    const span = [Math.floor(seconds / 3600) && `${Math.floor(seconds / 3600)}시간`, Math.floor((seconds % 3600) / 60) && `${Math.floor((seconds % 3600) / 60)}분`, seconds % 60 && `${seconds % 60}초`].filter(Boolean).join(' ');
    return { text: `${label === '타이머' ? '' : `${label} `}타이머 ${span}, ${timer?.at ? timeKey(new Date(timer.at)) : timeKey(new Date(at))}에 알려 드릴게요.`, timer: { ...timer, at: timer?.at ?? at, label, seconds } };
  },
};
