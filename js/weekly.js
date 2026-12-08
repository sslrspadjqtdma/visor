// F26 주간 리포트: 이번 주(월~일, 서울 시각)를 코드로 집계하고, 총평만 Gemini에 맡긴다. 결과는 Vault에 저장한다.
import { get } from './storage.js';
import { runSkill } from './router.js';
import { byWhen } from './schedule-data.js';
import { saveDoc } from './vault.js';
import { el } from './utils.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LIST = 20; // 종류마다 Gemini에 보낼 일의 수

// 서울은 늘 UTC+9다. ['2026-12-08', '14:30']
export const seoul = (at) => new Date(at + 9 * 60 * 60 * 1000).toISOString().split(/[T.]/).map((s, i) => (i === 1 ? s.slice(0, 5) : s));

// 그 시각이 든 주의 월요일과 일요일
export function weekOf(at) {
  const weekday = (new Date(`${seoul(at)[0]}T00:00Z`).getUTCDay() + 6) % 7; // 월요일이 0
  return { from: seoul(at - weekday * DAY_MS)[0], to: seoul(at + (6 - weekday) * DAY_MS)[0] };
}

// ── 변경 로그(F4) 읽기 ── 줄의 모양은 js/changelog.js를 따른다.

const ITEM = /^(\d{4}-\d{2}-\d{2}) \d{2}:\d{2} (저장|수정|삭제) (일정|할 일) (.+) \((\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?( 완료)?\)$/;
const DOC = /^(\d{4}-\d{2}-\d{2}) \d{2}:\d{2} 저장 ((\d{4}-\d{2}-\d{2})-.+\.md)$/;

// 로그를 처음부터 따라가며 일마다 언제 끝내고 미뤘는지 적는다. 로그에는 id가 없어 제목으로 잇는다.
function replay(log) {
  const items = [];
  for (const text of log) {
    const match = text.match(ITEM);
    if (!match) continue;
    const [, day, verb, , title, date, time = null, mark] = match;
    const done = Boolean(mark);
    if (verb === '저장') {
      items.push({ title, date, time, done, doneDay: '', movedDay: '', removed: false });
      continue;
    }
    const same = items.filter((i) => i.title === title && i.time === time && !i.removed);
    let item = same.find((i) => i.date === date && (verb === '수정' ? i.done !== done : i.done === done)) ?? same.find((i) => i.done === done) ?? same[0];
    if (!item) {
      // 로그를 남기기 전부터 있던 일. 앞으로의 날짜로 고쳤으면 미룬 것으로 본다.
      item = { title, date: !done && date > day ? day : date, time, done: false, doneDay: '', movedDay: '', removed: false };
      items.push(item);
    }
    if (verb === '삭제') {
      item.removed = true;
      continue;
    }
    if (done !== item.done) item.doneDay = done ? day : '';
    if (!done && date > item.date) item.movedDay = day;
    Object.assign(item, { date, done });
  }
  return items;
}

// 한 주의 집계. 미완료는 로그에 없던 일도 빠지지 않게 지금 남은 일에서 찾는다.
export function tally({ log, schedules, words, vault }, now) {
  const { from, to } = weekOf(now);
  const [today, time] = seoul(now);
  const inWeek = (day) => day >= from && day <= to;
  const items = replay(log);
  const done = items.filter((i) => i.done && inWeek(i.doneDay)).sort(byWhen); // 끝내고 지운 일도 센다
  const moved = items.filter((i) => !i.done && !i.removed && inWeek(i.movedDay)).sort(byWhen);

  const isDue = (i) => (i.time ? i.date >= from && `${i.date} ${i.time}` <= `${today} ${time}` : i.date <= today);
  const isMoved = (i) => moved.some((m) => m.title === i.title && m.date === i.date && m.time === i.time);
  const open = schedules.filter((i) => !i.done && isDue(i) && !isMoved(i)).sort(byWhen);

  // 백업을 복원해 한꺼번에 적힌 옛 문서와 주간 리포트 자신은 세지 않는다.
  const docs = new Set(
    log.map((text) => text.match(DOC)).filter((m) => m && inWeek(m[1]) && inWeek(m[3]) && !/-weekly\.md$/.test(m[2])).map((m) => m[2]),
  );
  const memos = vault.filter((doc) => doc.type === 'memo' && inWeek(seoul(Date.parse(doc.created))[0])).length;
  return { from, to, done, open, moved, docs: docs.size, memos, words: words.filter((w) => inWeek(w.saved)).length };
}

// ── 리포트 ──

const monthDay = (date) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`;
const line = ({ date, time, title }) => `- ${[monthDay(date), time, title].filter(Boolean).join(' ')}`;
const lines = (items) => items.map(line).join('\n') || '- 없음';

// 총평. 만들지 못해도 집계는 보여 주도록 이유를 대신 돌려준다.
async function writeReview(text, counts, { done, open, moved }, signal) {
  const list = (items) => lines(items.slice(0, MAX_LIST));
  const context = `## 이번 주 집계\n${counts}\n\n완료:\n${list(done)}\n\n미완료:\n${list(open)}\n\n미룬 일(지금 잡힌 날짜):\n${list(moved)}`;
  try {
    const data = await runSkill('weekly', `${text || '이번 주를 돌아봐 줘.'}\n\n${context}`, { signal, json: true, dates: true });
    return (typeof data?.review === 'string' && data.review.replace(/\s+/g, ' ').trim()) || '총평은 만들지 못했어요.';
  } catch (e) {
    if (signal.aborted) throw e;
    console.warn('주간 총평:', e.message);
    return `총평은 만들지 못했어요. ${e.kind ? e.message : ''}`.trim();
  }
}

export async function weekly(text, signal) {
  const now = Date.now();
  const [log, schedules, vault, { words }] = await Promise.all([get('changelog'), get('schedules'), get('vault'), get('settings')]);
  const result = tally({ log, schedules, words, vault }, now);
  const { from, to, done, open, moved } = result;
  if (!done.length && !open.length && !moved.length && !result.docs && !result.memos && !result.words) return { message: '이번 주에 정리할 기록이 없어요.' };

  const counts = `완료 ${done.length}개, 미완료 ${open.length}개, 미룬 일 ${moved.length}개, Vault 저장 ${result.docs}개, 메모 ${result.memos}개, 저장한 단어 ${result.words}개`;
  const review = await writeReview(text, counts, result, signal);
  signal.throwIfAborted(); // 그사이 카드를 닫았으면 저장하지 않는다

  const title = `${monthDay(from)}~${monthDay(to)} 주간 리포트`;
  const lists = [['완료', done], ['미완료', open], ['미룬 일', moved]];
  const body = [`## 이번 주\n${counts}`, ...lists.map(([name, items]) => `## ${name}\n${lines(items)}`), `## 총평\n${review}`].join('\n\n');
  const file = await saveDoc({ daily: true, type: 'weekly', title, summary: counts, body });
  return {
    title,
    file,
    view: () =>
      el(
        'article',
        { className: 'routine' },
        el('strong', { textContent: title }),
        el('p', { textContent: counts }),
        ...lists.flatMap(([name, items]) => [el('h3', { textContent: `${name} ${items.length}` }), el('div', { textContent: lines(items) })]),
        el('h3', { textContent: '총평' }),
        el('p', { textContent: review }),
        el('p', { className: 'hint', textContent: 'Vault에 저장했어요.' }),
      ),
    reply: [title, counts, ...lists.map(([name, items]) => `${name}\n${lines(items)}`), `총평\n${review}`].join('\n\n'),
    speech: `이번 주는 ${counts}예요.\n${review}`,
  };
}
