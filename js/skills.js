// 스킬의 알맹이. 화면을 쓰지 않아 새 탭(actions.js)과 서비스 워커(phone.js)가 함께 쓴다.
import { runSkill } from './router.js';
import { GeminiError } from './gemini.js';
import { addItem } from './schedule-data.js';
import { findDocs } from './vault.js';
import { weatherContext } from './weather.js';
import { dateKey } from './utils.js';

const dayFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });

// 2월 30일처럼 없는 날짜도 거른다.
function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKey(new Date(`${value}T00:00`)) === value;
}

const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

function readItem(raw) {
  const title = typeof raw?.title === 'string' ? raw.title.trim().slice(0, 100) : '';
  const date = isDate(raw?.date) ? raw.date : '';
  const time = isTime(raw?.time) ? raw.time : null;
  const timeOk = time !== null || raw?.time === null || raw?.time === undefined;
  return { title, date, time, ok: Boolean(title && date && timeOk) };
}

function describe({ title, date, time }) {
  const day = dayFormat.format(new Date(`${date}T00:00`));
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

  for (const { title, date, time } of good) await addItem({ title, date, time });
  const lines = good.length ? ['추가했어요.', ...good.map(describe)] : [];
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

const DOC_TYPES = { ask: '답변', summary: '요약', brief: '브리핑', plan: '계획', close: '마감' };

// 저장한 문서를 찾는다. conditions는 무엇으로 찾았는지 보여 줄 글.
export async function searchVault(text, signal, now = new Date()) {
  const data = await runSkill('vault', text, { signal, json: true, dates: now });
  const [from, to] = [data?.from, data?.to].map((d) => (isDate(d) ? d : ''));
  const type = Object.hasOwn(DOC_TYPES, data?.type) ? data.type : '';
  const words = Array.isArray(data?.keywords) ? data.keywords : [];
  const keywords = words.map((w) => (typeof w === 'string' ? w.trim() : '')).filter(Boolean);
  const docs = await findDocs({ from, to, type, keywords });

  const period = from === to ? from : `${from} ~ ${to}`;
  const conditions = [period, DOC_TYPES[type], ...keywords].filter(Boolean).join(' · ') || '전체';
  return { docs, conditions };
}

export async function tellWeather(text, signal) {
  const context = await weatherContext(signal);
  return runSkill('weather', text, { signal, dates: true, context });
}
