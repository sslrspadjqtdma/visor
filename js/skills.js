// 스킬의 알맹이. 화면을 쓰지 않아 새 탭(actions.js)과 서비스 워커(phone.js)가 함께 쓴다.
import { runSkill } from './router.js';
import { GeminiError } from './gemini.js';
import { addItem, addedNotice } from './schedule-data.js';
import { findDocs } from './vault.js';
import { findWords } from './words.js';
import { listKind } from './list-kind.js';
import { weatherContext, weatherLine } from './weather.js';
import { dateKey, seoulTime } from './utils.js';

const dayFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' });

// 2월 30일처럼 없는 날짜도 거른다.
export function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKey(seoulTime(value)) === value;
}

export const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

function readItem(raw) {
  const title = typeof raw?.title === 'string' ? raw.title.trim().slice(0, 100) : '';
  const date = isDate(raw?.date) ? raw.date : '';
  const time = isTime(raw?.time) ? raw.time : null;
  const timeOk = time !== null || raw?.time === null || raw?.time === undefined;
  return { title, date, time, ok: Boolean(title && date && timeOk) };
}

function describe({ title, date, time }) {
  const day = dayFormat.format(seoulTime(date));
  return time ? `- ${day} ${time} ${title}` : `- 할 일: ${title} (${day})`;
}

// 읽어 낸 일정을 추가한다. now는 '내일' 같은 말의 기준. → 안내 문장들과, 날짜·시간을 정하지 못한 일정
export async function addSchedules(text, signal, now = new Date()) {
  const data = await runSkill('schedule', text, { signal, json: true, dates: now });
  signal.throwIfAborted(); // 그사이 취소했으면 추가하지 않는다

  const found = (Array.isArray(data?.items) ? data.items : []).map(readItem);
  const items = found.length ? found : [readItem({ title: text, time: 'unknown' })];
  const good = items.filter((i) => i.ok);
  const bad = items.filter((i) => !i.ok);

  const added = [];
  const same = [];
  for (const item of good) ((await addItem(item)) ? added : same).push(item);
  const notices = added.map((i) => (i.date === dateKey() ? '추가했어요.' : addedNotice(i)));
  const lines = [...new Set(notices), ...added.map(describe)];
  if (same.length) lines.push('이미 있어서 추가하지 않았어요.', ...same.map(describe));
  if (bad.length) {
    const names = bad.map((i) => i.title).filter(Boolean).join(', ');
    lines.push(`날짜나 시간을 정하지 못해 추가하지 않았어요${names ? `: ${names}` : ''}`);
  }
  return { lines, bad };
}

// search는 실시간 정보가 필요한 질문인지
export async function answerQuestion(text, signal, context = '') {
  const data = await runSkill('ask', text, { signal, json: true, callUser: true, dates: true, context });
  const answer = typeof data?.answer === 'string' ? data.answer.trim() : '';
  if (!answer) throw new GeminiError('retry', 'AI 답변을 읽지 못했어요. 다시 시도하세요.');
  return { answer, search: data.search === true };
}

const DOC_TYPES = { ask: '답변', summary: '요약', translate: '번역', brief: '브리핑', plan: '계획', close: '마감', feed: '소식', memo: '메모' };

// '메모', '메모들'처럼 문서 종류를 뜻하는 낱말인지. 제목이나 태그에 없는 말이라 검색어로 쓰면 아무것도 찾지 못한다.
const isTypeWord = (word, type) => ['', '들', '장', '목록'].some((end) => word === DOC_TYPES[type] + end || word === type);

// 저장한 문서(단어를 찾으면 words)를 찾는다. conditions는 무엇으로 찾았는지 보여 줄 글, filter는 저장 목록 팝업에 줄 조건.
export async function searchVault(text, signal, now = new Date()) {
  const kind = listKind(text);
  if (kind === 'memo') return { type: 'memo', docs: await findDocs({ type: 'memo' }), conditions: DOC_TYPES.memo, filter: {} };
  if (kind === 'words') return { words: await findWords(), conditions: '단어장', filter: {} };
  const data = await runSkill('vault', text, { signal, json: true, dates: now });
  const [from, to] = [data?.from, data?.to].map((d) => (isDate(d) ? d : ''));
  const words = (Array.isArray(data?.keywords) ? data.keywords : []).map((w) => (typeof w === 'string' ? w.trim() : '')).filter(Boolean);
  const isMemo = data?.type !== 'word' && words.some((w) => isTypeWord(w, 'memo')); // 종류 대신 검색어에 담았다
  const type = Object.hasOwn(DOC_TYPES, data?.type) ? data.type : isMemo ? 'memo' : '';
  const keywords = words.filter((w) => !type || !isTypeWord(w, type));
  const period = from === to ? from : `${from} ~ ${to}`;
  const filter = { text: keywords.join(' '), from, to };
  const label = (kind) => [period, kind, ...keywords].filter(Boolean).join(' · ') || '전체';
  if (data?.type === 'word') return { words: await findWords({ from, to, keywords }), conditions: label('단어장'), filter };
  return { type, docs: await findDocs({ from, to, type, keywords }), conditions: label(DOC_TYPES[type]), filter };
}

export async function tellWeather(text, signal) {
  const { context, note } = await weatherContext(signal);
  try {
    const answer = await runSkill('weather', text, { signal, dates: true, context });
    return note ? `${answer}\n${note}` : answer;
  } catch (e) {
    // 인터넷이 끊겼으면 받아 둔 날씨를 AI 없이 한 줄로 알린다.
    const line = e.offline && !signal.aborted ? await weatherLine(signal) : '';
    if (!line) throw e;
    return line;
  }
}
