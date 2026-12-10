// F39 계산: 숫자+연산(사칙연산·%·할인·몇 퍼센트)이나 숫자+단위면 라우터·Gemini 없이 바로 계산한다(AI 0회).
// eval·Function을 쓰지 않고 직접 읽는다. 금액+통화(100달러 원화로)는 fx로 넘긴다.
import { readFx } from './fx.js';
import { el } from './utils.js';
import { addClip } from './clip-history.js';

// ── 숫자 보여 주기 ──

// 소수 둘째 자리까지 반올림, 정수면 소수 없이
const fmt = (value) => new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 }).format(Number(value.toPrecision(12)));

// 질문 끝에 붙는 말. 단위·식을 뺀 나머지가 이것뿐이어야 계산으로 본다.
const FILLERS = [
  '계산해줘', '계산해', '계산', '변환해줘', '변환', '환산해줘', '환산', '바꿔줘', '바꾸면', '바꿔', '알려줘', '알려',
  '얼마예요', '얼마에요', '얼마야', '얼마지', '얼마', '인가요', '이에요', '예요', '이야', '이지', '주세요', '하면', '해줘',
  '몇', '좀', '단위', '으로', '에서', '줘', '해', '야', '요', '은', '는', '이', '가', '로', '를', '을', '면', '도',
  'to', 'in', 'is', '=', '?', '？', '!', '.', ',', '~',
];
const fillerPattern = new RegExp(FILLERS.map((w) => w.replace(/[.?!=~]/g, '\\$&')).join('|'), 'gi');
const onlyFiller = (text) => !text.replace(fillerPattern, '').trim();

// ── 1. 사칙연산 ── + - * / % ^, 괄호. 200+10%처럼 더하기·빼기 뒤의 %는 계산기처럼 200의 10%를 더한다.

function tokenize(text) {
  const tokens = [];
  const re = /\s*(\d+(?:\.\d+)?|\.\d+|[-+*/%^()])/y;
  let at = 0;
  while (at < text.length) {
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m) return /^\s*$/.test(text.slice(at)) ? tokens : null;
    tokens.push(m[1]);
    at = re.lastIndex;
  }
  return tokens;
}

function evaluate(tokens) {
  let i = 0;
  let ops = 0; // 두 수 사이 연산 개수. 0이면 그냥 숫자라 계산이 아니다.
  const peek = () => tokens[i];
  const isNum = (t) => t !== undefined && /^[\d.]/.test(t);

  // → { v, pct }  pct는 '10%'처럼 %로 끝난 값인지
  function primary() {
    const t = tokens[i++];
    if (t === '(') {
      const v = expr();
      if (tokens[i++] !== ')') throw new Error('괄호');
      return { v, pct: false };
    }
    if (!isNum(t)) throw new Error('숫자 없음');
    // 뒤에 숫자·괄호가 오지 않는 %는 퍼센트, 오면 나머지 연산
    if (peek() === '%' && !isNum(tokens[i + 1]) && tokens[i + 1] !== '(') {
      i++;
      return { v: Number(t) / 100, pct: true };
    }
    return { v: Number(t), pct: false };
  }
  function unary() {
    if (peek() === '-' || peek() === '+') {
      const sign = tokens[i++] === '-' ? -1 : 1;
      const r = unary();
      return { v: sign * r.v, pct: r.pct };
    }
    return power();
  }
  function power() {
    const base = primary();
    if (peek() !== '^') return base;
    i++;
    ops++;
    return { v: base.v ** unary().v, pct: false };
  }
  function term() {
    let left = unary();
    while (['*', '/', '%'].includes(peek())) {
      const op = tokens[i++];
      ops++;
      const right = unary().v;
      if (op !== '*' && right === 0) throw Object.assign(new Error('0으로 나눌 수 없어요.'), { zero: true });
      left = { v: op === '*' ? left.v * right : op === '/' ? left.v / right : left.v % right, pct: false };
    }
    return left;
  }
  function expr() {
    let left = term().v;
    while (peek() === '+' || peek() === '-') {
      const op = tokens[i++];
      ops++;
      const right = term();
      const amount = right.pct ? left * right.v : right.v;
      left = op === '+' ? left + amount : left - amount;
    }
    return left;
  }

  const value = expr();
  if (i !== tokens.length) throw new Error('남은 글자');
  return { value, ops };
}

const WORD_OPS = [[/더하기/g, '+'], [/빼기/g, '-'], [/곱하기/g, '*'], [/나누기/g, '/'], [/[×xX]/g, '*'], [/÷/g, '/'], [/[−–]/g, '-'], [/\*\*/g, '^']];

function readExpression(text) {
  let s = text.replace(/(\d),(?=\d{3})/g, '$1'); // 1,000 → 1000
  for (const [re, op] of WORD_OPS) s = s.replace(re, op);
  s = s.replace(/(퍼센트|프로)/g, '%').replace(fillerPattern, (w) => (/^[.,]$/.test(w) ? w : ' '));
  s = s.replace(/[\s,]+$/, '').replace(/\.$/, '').trim();
  if (!/^[\d.\s+\-*/%^()]+$/.test(s) || !/\d/.test(s)) return null;
  if (/^\d+(?:-\d+){2,}$/.test(s.replace(/\s/g, ''))) return null; // 2026-12-10, 010-1234-5678
  const tokens = tokenize(s);
  if (!tokens) return null;
  let result;
  try {
    result = evaluate(tokens);
  } catch (e) {
    if (e.zero && /\d\s*[/%]\s*0/.test(s)) return { expr: s, error: e.message };
    return null;
  }
  if (!result.ops || !Number.isFinite(result.value)) return null;
  const shown = s.replace(/\s+/g, ' ').replace(/\s*([+\-*/^])\s*/g, ' $1 ').replace(/\( /g, '(').replace(/ \)/g, ')').replace(/\*/g, '×').replace(/\//g, '÷').trim();
  return { expr: shown, answer: fmt(result.value) };
}

// ── 2. 할인·퍼센트 ── '3만 5천원에서 15% 할인', '2만원의 15%', '3천은 2만의 몇 퍼센트'

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?\s*(?:[억만천]\s*(?:\d[\d,]*(?:\.\d+)?\s*[천백]?)?)?)`;
const PCT = String.raw`\s*(?:%|퍼센트|프로)`;
const WON = String.raw`\s*(원)?`;

// '3만 5천' → 35000
function readNumber(text) {
  const units = { 억: 1e8, 만: 1e4, 천: 1e3, 백: 100 };
  let total = 0;
  for (const [, n, unit] of text.matchAll(/(\d[\d,]*(?:\.\d+)?)?\s*([억만천백]?)/g)) {
    if (n || unit) total += (n ? Number(n.replaceAll(',', '')) : 1) * (units[unit] ?? 1);
  }
  return total;
}

const DOWN = /^(할인|세일|인하|내리면|빼면|싸게|감소|줄면|줄이면)/;
const UP = /^(인상|증가|올리면|오르면|더하면|비싸게|늘면|늘리면)/;

function readPercent(text) {
  const t = text.trim();
  // 할인·인상
  let m = t.match(new RegExp(`^${NUM}${WON}\\s*(?:에서|의|을|를|짜리|인데)?\\s*${NUM}${PCT}\\s*(.*)$`));
  if (m) {
    const [, a, won, b, tail] = m;
    const change = tail.match(DOWN) ?? tail.match(UP);
    if (change && onlyFiller(tail.slice(change[0].length).replace(/^(하면|되면|하고|된|한)/, ''))) {
      const base = readNumber(a);
      const rate = readNumber(b);
      const down = DOWN.test(change[0]);
      const diff = (base * rate) / 100;
      const unit = won ? '원' : '';
      const value = down ? base - diff : base + diff;
      return {
        expr: `${fmt(base)}${unit} ${down ? '−' : '+'} ${fmt(rate)}% (${down ? '할인' : '인상'})`,
        answer: `${fmt(value)}${unit}`,
        note: `${down ? '할인액' : '오른 금액'} ${fmt(diff)}${unit}`,
      };
    }
  }
  // A의 B%
  m = t.match(new RegExp(`^${NUM}${WON}\\s*의\\s*${NUM}${PCT}(.*)$`));
  if (m && onlyFiller(m[4])) {
    const base = readNumber(m[1]);
    const rate = readNumber(m[3]);
    const unit = m[2] ? '원' : '';
    return { expr: `${fmt(base)}${unit}의 ${fmt(rate)}%`, answer: `${fmt((base * rate) / 100)}${unit}` };
  }
  // A는 B의 몇 퍼센트
  m = t.match(new RegExp(`^${NUM}${WON}\\s*(?:은|는|이|가)\\s*${NUM}${WON}\\s*의\\s*몇${PCT}(.*)$`));
  if (m && onlyFiller(m[5])) {
    const part = readNumber(m[1]);
    const whole = readNumber(m[3]);
    if (!whole) return { expr: `${fmt(part)} ÷ 0`, error: '0으로 나눌 수 없어요.' };
    return { expr: `${fmt(part)} ÷ ${fmt(whole)} × 100`, answer: `${fmt((part / whole) * 100)}%` };
  }
  return null;
}

// ── 3. 단위 ── 기준: 길이 m, 무게 kg, 넓이 ㎡, 부피 L. 온도는 따로 계산한다.

const UNITS = [
  // 길이
  { id: 'mm', dim: 'len', f: 0.001, label: 'mm', names: ['mm', '밀리미터'] },
  { id: 'cm', dim: 'len', f: 0.01, label: 'cm', names: ['cm', '센티미터', '센치미터', '센티', '센치'], to: 'in' },
  { id: 'm', dim: 'len', f: 1, label: 'm', names: ['m', '미터'] },
  { id: 'km', dim: 'len', f: 1000, label: 'km', names: ['km', '킬로미터', '키로미터'] },
  { id: 'in', dim: 'len', f: 0.0254, label: '인치', names: ['inches', 'inch', 'in', '인치'], to: 'cm' },
  { id: 'ft', dim: 'len', f: 0.3048, label: '피트', names: ['feet', 'foot', 'ft', '피트'], to: 'cm' },
  { id: 'yd', dim: 'len', f: 0.9144, label: '야드', names: ['yards', 'yard', 'yd', '야드'], to: 'm' },
  { id: 'mi', dim: 'len', f: 1609.344, label: '마일', names: ['miles', 'mile', 'mi', '마일'], to: 'km' },
  // 무게
  { id: 'mg', dim: 'mass', f: 1e-6, label: 'mg', names: ['mg', '밀리그램'] },
  { id: 'g', dim: 'mass', f: 0.001, label: 'g', names: ['g', '그램'] },
  { id: 'kg', dim: 'mass', f: 1, label: 'kg', names: ['kg', '킬로그램', '키로그램', '킬로', '키로'], to: 'lb' },
  { id: 't', dim: 'mass', f: 1000, label: '톤', names: ['ton', '톤'] },
  { id: 'oz', dim: 'mass', f: 0.028349523125, label: '온스', names: ['oz', '온스'], to: 'g' },
  { id: 'lb', dim: 'mass', f: 0.45359237, label: '파운드', names: ['lbs', 'lb', '파운드'] }, // '10파운드'만 있으면 통화일 수 있어 기본 변환은 없다
  { id: 'geun', dim: 'mass', f: 0.6, label: '근', names: ['근'], to: 'g' },
  // 넓이
  { id: 'cm2', dim: 'area', f: 1e-4, label: '㎠', names: ['cm2', 'cm²', '㎠', '제곱센티미터', '평방센티미터'] },
  { id: 'm2', dim: 'area', f: 1, label: '㎡', names: ['m2', 'm²', '㎡', '제곱미터', '평방미터', '스퀘어미터'], to: 'pyeong' },
  { id: 'km2', dim: 'area', f: 1e6, label: '㎢', names: ['km2', 'km²', '㎢', '제곱킬로미터', '평방킬로미터'] },
  { id: 'pyeong', dim: 'area', f: 400 / 121, label: '평', names: ['평'], to: 'm2' },
  { id: 'ha', dim: 'area', f: 1e4, label: '헥타르', names: ['ha', '헥타르'], to: 'm2' },
  { id: 'acre', dim: 'area', f: 4046.8564224, label: '에이커', names: ['acres', 'acre', '에이커'], to: 'm2' },
  { id: 'ft2', dim: 'area', f: 0.09290304, label: '제곱피트', names: ['sqft', 'ft2', 'ft²', '제곱피트', '평방피트'], to: 'm2' },
  // 부피
  { id: 'ml', dim: 'vol', f: 0.001, label: 'mL', names: ['ml', '㎖', 'cc', '밀리리터', '미리리터'] },
  { id: 'l', dim: 'vol', f: 1, label: 'L', names: ['l', 'ℓ', '리터'] },
  { id: 'gal', dim: 'vol', f: 3.785411784, label: '갤런', names: ['gallons', 'gallon', 'gal', '갤런'], to: 'l' },
  // 온도
  { id: 'c', dim: 'temp', label: '°C', names: ['°c', '℃', '도c', '섭씨', 'celsius'], to: 'f' },
  { id: 'f', dim: 'temp', label: '°F', names: ['°f', '℉', '도f', '화씨', 'fahrenheit'], to: 'c' },
  { id: 'k', dim: 'temp', label: 'K', names: ['켈빈', 'kelvin'], to: 'c' },
];
const byId = Object.fromEntries(UNITS.map((u) => [u.id, u]));
const NAMES = UNITS.flatMap((u) => u.names.map((name) => ({ name, unit: u }))).sort((a, b) => b.name.length - a.name.length);
const isAscii = (ch) => /[a-z0-9²]/i.test(ch ?? '');

// text 안에서 가장 긴 단위 이름 하나. atStart면 맨 앞만 본다. → { unit, at, end }
function findUnit(text, atStart = false) {
  const lower = text.toLowerCase();
  for (const { name, unit } of NAMES) {
    let at = atStart ? (lower.startsWith(name) ? 0 : -1) : lower.indexOf(name);
    while (at >= 0) {
      const end = at + name.length;
      // 영문 단위는 앞뒤가 영문·숫자가 아니어야 한다(in이 inside 속에서 잡히지 않게)
      const ascii = /^[a-z]/.test(name);
      if (!ascii || (!isAscii(lower[end]) && (atStart || !/[a-z]/.test(lower[at - 1] ?? '')))) return { unit, at, end };
      at = atStart ? -1 : lower.indexOf(name, at + 1);
    }
  }
  return null;
}

function toBase(value, unit) {
  if (unit.dim !== 'temp') return value * unit.f;
  if (unit.id === 'f') return ((value - 32) * 5) / 9;
  if (unit.id === 'k') return value - 273.15;
  return value;
}
function fromBase(value, unit) {
  if (unit.dim !== 'temp') return value / unit.f;
  if (unit.id === 'f') return (value * 9) / 5 + 32;
  if (unit.id === 'k') return value + 273.15;
  return value;
}

function readUnits(text) {
  let t = text.trim().replace(/(\d),(?=\d{3})/g, '$1');
  t = t.replace(/^(섭씨|화씨)\s*(-?\d+(?:\.\d+)?)\s*도?/, '$2$1'); // '섭씨 30도' → '30섭씨'
  const m = t.match(/^(-?\d+(?:\.\d+)?)\s*/);
  if (!m) return null;
  const value = Number(m[1]);
  let rest = t.slice(m[0].length);
  rest = rest.replace(/^도\s*(?=섭씨|화씨|c\b|f\b)/i, '도'); // '30도 C' → '30도C'
  const from = findUnit(rest, true);
  if (!from) return null;
  rest = rest.slice(from.end);
  const target = findUnit(rest);
  let to;
  if (target) {
    to = target.unit;
    rest = rest.slice(0, target.at) + rest.slice(target.end);
  } else to = byId[from.unit.to];
  if (!to || to.dim !== from.unit.dim || to === from.unit || !onlyFiller(rest)) return null;
  const result = fromBase(toBase(value, from.unit), to);
  return { expr: `${fmt(value)} ${from.unit.label}`, answer: `${fmt(result)} ${to.label}` };
}

// ── 판별 ──

const FX_NEAR = /[$¥€£]\s*\d|\d\s*[억만천백]?\s*(?:호주|캐나다|홍콩|싱가포르|뉴질랜드)?\s*(?:달러|엔화?|유로|위안|파운드|스위스\s*프랑|바트|필리핀\s*페소|usd|jpy|eur|cny|gbp)/i;

// → 계산 결과 { expr, answer, note } | { expr, error } | null
export function readCalc(text) {
  if (!/\d/.test(text) || text.length > 80) return null;
  return readUnits(text) ?? readPercent(text) ?? readExpression(text);
}

// 라우터 전에 코드로 고른다. → 'calc' | 'fx' | ''(라우터로)
export function calcSkill(text) {
  if (readCalc(text)) return 'calc';
  const fx = FX_NEAR.test(text) && readFx(text);
  return fx && fx.amount > 0 && fx.from !== fx.to ? 'fx' : '';
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 떠 있는 창(iframe)처럼 clipboard 권한이 없는 곳
    const area = el('textarea', { value: text, style: 'position:fixed;opacity:0' });
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('복사 실패');
  }
  addClip(text).catch((e) => console.warn('복사 기록:', e.message)); // 붙여넣기 칩·Alt+Shift+V 목록
}

// → 카드 결과 { title, message, speech }
export async function makeCalc(text) {
  const calc = readCalc(text);
  if (!calc) return { message: '계산할 식을 알아듣지 못했어요. "3+4*2", "30평은 몇 제곱미터"처럼 적어 주세요.', error: true };
  if (calc.error) return { message: `${calc.expr}\n${calc.error}`, error: true };
  const copy = el('button', {
    type: 'button',
    className: 'search-more',
    textContent: '복사',
    onclick: () =>
      copyText(calc.answer).then(
        () => (copy.textContent = '복사했어요'),
        () => (copy.textContent = '복사하지 못했어요'),
      ),
  });
  const message = el(
    'div',
    { className: 'calc-card' },
    el('div', { className: 'answer-source hint calc-expr', textContent: calc.expr }),
    el('div', { className: 'calc-answer', textContent: `= ${calc.answer}` }),
    ...(calc.note ? [el('div', { className: 'answer-source hint', textContent: calc.note })] : []),
    el('div', { className: 'answer-source' }, copy),
  );
  message.dataset.summary = `${calc.expr} = ${calc.answer}`; // Vault 피드에는 식과 답만
  return { title: `계산: ${calc.expr}`, message, speech: `${calc.answer}입니다.` };
}
