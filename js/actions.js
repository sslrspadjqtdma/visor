// 라우터가 고른 스킬을 실행하고, 결과를 피드 추가 같은 동작으로 옮긴다.
import { pickSkill, runSkill } from './router.js';
import { addItem, fillForm } from './schedule.js';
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

async function schedule(text, signal) {
  const data = await runSkill('schedule', text, { signal, json: true, dates: true });
  signal.throwIfAborted(); // 그사이 카드를 닫았으면 추가하지 않는다

  const found = (Array.isArray(data?.items) ? data.items : []).map(readItem);
  const items = found.length ? found : [readItem({ title: text, time: 'unknown' })];
  const good = items.filter((i) => i.ok);
  const bad = items.filter((i) => !i.ok);

  for (const { title, date, time } of good) await addItem({ title, date, time });
  const lines = good.length ? ['추가했어요.', ...good.map(describe)] : [];
  if (bad.length) {
    fillForm(bad[0]);
    const names = bad.map((i) => i.title).filter(Boolean).join(', ');
    lines.push(`날짜나 시간을 정하지 못해 추가하지 않았어요${names ? `: ${names}` : ''}`);
    lines.push('오른쪽 입력 칸을 확인하고 추가를 눌러 주세요.');
  }
  return { message: lines.join('\n'), error: bad.length > 0 };
}

// doc은 사용자가 저장 버튼을 눌렀을 때 Vault에 남길 내용이다.
async function ask(text, signal) {
  const answer = await runSkill('ask', text, { signal });
  const doc = { type: 'ask', title: text, summary: answer, body: `## 질문\n${text}\n\n## 답변\n${answer}` };
  return { message: answer, doc };
}

const ACTIONS = {
  ask,
  schedule,
};

// 자유 입력: 라우터로 스킬을 고른 뒤 실행한다.
export async function runCommand(text, signal) {
  const { skill } = await pickSkill(text, signal);
  return ACTIONS[skill](text, signal);
}
