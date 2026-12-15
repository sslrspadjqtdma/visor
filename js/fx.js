// F24 환율 계산: Frankfurter의 기준 환율을 받아 직접 계산한다. 화면을 쓰지 않아 새 탭과 폰 명령이 함께 쓴다.
import { get, update } from './storage.js';

const URL_LATEST = 'https://api.frankfurter.dev/v1/latest?base=EUR';
const CACHE_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const NOTICE = '은행 거래 환율과 다를 수 있어요';

// kind는 GeminiError와 같은 뜻이다.
const fxError = (kind, message) => Object.assign(new Error(message), { kind });

async function download(signal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(URL_LATEST, { credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`환율 서버 ${res.status}`);
  const { date, rates } = await res.json();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(rates?.KRW > 0)) throw new Error('환율을 읽지 못함');
  return { at: Date.now(), date, rates: { ...rates, EUR: 1 } };
}

// 1유로 기준 환율 { at: 받은 시각, date: 기준 날짜, rates }. old는 새로 받지 못해 저장해 둔 것인지.
async function getRates(signal) {
  const saved = await get('fx');
  const age = Date.now() - saved?.at;
  if (age >= 0 && age < CACHE_MS) return saved;
  try {
    const fresh = await download(signal);
    await update('fx', () => fresh);
    return fresh;
  } catch (e) {
    signal?.throwIfAborted();
    console.warn('환율:', e.message);
    if (saved) return { ...saved, old: true };
    throw fxError('retry', '환율을 가져오지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.');
  }
}

// ── 보여 주기 ──

const SHORT = { KRW: '원', USD: '달러', JPY: '엔', EUR: '유로', CNY: '위안', GBP: '파운드' };
const names = new Intl.DisplayNames('ko', { type: 'currency' });
const isCode = (code) => typeof code === 'string' && /^[A-Z]{3}$/.test(code);

function money(value, code) {
  const digits = value < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 2 };
  const n = new Intl.NumberFormat('ko-KR', digits).format(value);
  return SHORT[code] ? `${n}${SHORT[code]}` : `${n} ${names.of(code)}`;
}

function dateLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

const unitOf = (code) => (['JPY', 'IDR'].includes(code) ? 100 : 1); // 우리나라에서 100단위로 부르는 통화

// ── 문장 읽기 ── 라우터를 부르지 못했을 때만 쓴다.

const WORDS = [
  ['AUD', /호주\s*달러/], ['CAD', /캐나다\s*달러/], ['HKD', /홍콩\s*달러/], ['SGD', /싱가포르\s*달러/], ['NZD', /뉴질랜드\s*달러/],
  ['USD', /달러|\$|USD/i], ['JPY', /엔화|엔|¥|JPY/i], ['EUR', /유로|€|EUR/i], ['CNY', /위안|CNY/i], ['GBP', /파운드|£|GBP/i],
  ['CHF', /스위스\s*프랑/], ['THB', /바트/], ['PHP', /필리핀\s*페소/], ['KRW', /원화|원|₩|KRW/i],
];
const ASKS = /환율|환전|얼마|몇|바꾸|바꿔|[화러엔로안드원으]로\s*[.?!]*$/;

// '3만 5천' → 35000
function readNumber(text) {
  const units = { 억: 1e8, 만: 1e4, 천: 1e3, 백: 100 };
  let total = 0;
  for (const [, n, unit] of text.matchAll(/([\d,]*\.?\d*)\s*([억만천백]?)/g)) {
    if (n || unit) total += (n ? Number(n.replaceAll(',', '')) : 1) * (units[unit] ?? 1);
  }
  return total;
}

// 환율을 묻는 문장이면 { amount, from, to }, 아니면 null.
export function readFx(text) {
  if (!ASKS.test(text)) return null;
  let rest = text;
  const found = [];
  for (const [code, pattern] of WORDS) {
    const match = rest.match(pattern);
    if (!match) continue;
    found.push({ code, at: match.index, end: match.index + match[0].length });
    rest = rest.slice(0, match.index) + '#'.repeat(match[0].length) + rest.slice(match.index + match[0].length); // '호주 달러'를 달러로 또 읽지 않게
  }
  found.sort((a, b) => a.at - b.at);
  if (!found.length) return null;
  const number = rest.match(/(?:[\d,.]+\s*[억만천백]?|[억만천백])(?:\s*[\d,.]*\s*[억만천백])*/);
  const amount = number ? readNumber(number[0]) : null;
  // 금액 바로 뒤(100달러)나 바로 앞($100)의 통화를 바꾼다. 금액이 없으면 원이 아닌 통화를 바꾼다.
  const end = number && number.index + number[0].length;
  const after = number && found.find((f) => f.at >= end && !rest.slice(end, f.at).trim());
  const before = number && found.find((f) => f.end <= number.index && !rest.slice(f.end, number.index).trim());
  const isTarget = after && /^으?로/.test(text.slice(after.end)); // '호주 달러 200 원화로'의 원화
  const near = before && isTarget ? before : (after ?? before);
  const from = (near ?? found.find((f) => f.code !== 'KRW') ?? found[0]).code;
  const to = found.find((f) => f.code !== from)?.code ?? (from === 'KRW' ? 'USD' : 'KRW');
  return { amount, from, to };
}

// args는 라우터가 읽은 { amount, from, to }. 쓸 수 없으면 문장에서 읽는다. → { message, speech, error }
export async function tellFx(text, signal, args) {
  const ask = isCode(args?.from) && isCode(args?.to) ? args : readFx(text);
  if (!ask || ask.from === ask.to) {
    return { message: '어떤 통화를 바꿀지 알아듣지 못했어요. "100달러 원화로", "엔화 환율"처럼 적어 주세요.', error: true };
  }
  const { from, to } = ask;
  const amount = typeof ask.amount === 'number' && ask.amount > 0 && ask.amount < 1e15 ? ask.amount : unitOf(from);
  const { date, rates, old } = await getRates(signal);
  signal?.throwIfAborted();
  const missing = [from, to].find((code) => !Object.hasOwn(rates, code));
  if (missing) return { message: `${names.of(missing)} 환율은 제공되지 않아 계산하지 못했어요.`, error: true };

  const rate = rates[to] / rates[from];
  const result = money(amount * rate, to);
  const unit = unitOf(from);
  const day = dateLabel(date);
  const oldNote = old ? '새 환율을 받지 못해 저장해 둔 환율로 계산했어요.' : '';
  const lines = [
    `${money(amount, from)} = ${result}`,
    ...(amount === unit ? [] : [`환율: ${money(unit, from)} = ${money(unit * rate, to)}`]),
    `기준 날짜: ${day}`,
    ...(oldNote ? [oldNote] : []),
    NOTICE,
  ];
  const speech = `${money(amount, from)}, 약 ${result}입니다. ${day} 기준입니다. ${oldNote} ${NOTICE}.`.replace(/\s+/g, ' ');
  return { message: lines.join('\n'), speech, error: false };
}
