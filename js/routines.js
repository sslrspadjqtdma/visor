// 하루 리듬 스킬: brief·plan·close. 실행하면 결과를 Vault에 저장한다.
// 결과의 view()는 응답 영역에 보여 줄 요소를, reply는 폰에 답장할 글을 준다. 서비스 워커에서는 view를 부르지 않는다.
import { runSkill } from './router.js';
import { GeminiError } from './gemini.js';
import { todayItems, moveItems } from './schedule-data.js';
import { update } from './storage.js';
import { listDocs, saveDoc } from './vault.js';
import { countMemos } from './memo.js';
import { weatherLine } from './weather.js';
import { weekly } from './weekly.js';
import { el, dateKey, dateParts } from './utils.js';

const RECENT_DOCS = 3;
const MAX_DOC = 1000; // 최근 결과물 하나에서 보낼 글자 수
const ORDER = ['첫째', '둘째', '셋째'];

const DAY_MS = 24 * 60 * 60 * 1000;
const monthDay = (d) => `${dateParts(d)[1]}월 ${dateParts(d)[2]}일`;
const line = ({ date, time, title }, today) =>
  `- ${[date === today ? '' : date, time].filter(Boolean).join(' ')} ${title}`.replace('-  ', '- ');

// 오늘 일정과 최근 결과물 3개. 'AI 정리 허용'을 켜지 않은 출처의 제목이 Gemini로 가지 않게 소식 문서는 뺀다.
// 메모(F29)는 AI 이용을 막은 페이지의 글일 수 있어 뺀다.
// firstType이 있으면 오늘 만든 그 종류의 문서를 먼저 넣는다.
async function buildContext({ open, done }, today, firstType) {
  const docs = (await listDocs()).filter((doc) => !['feed', 'memo'].includes(doc.type));
  const isFirst = (doc) => doc.type === firstType && doc.created.slice(0, 10) === today;
  const recent = [...docs.filter(isFirst).slice(0, 1), ...docs.filter((doc) => !isFirst(doc))].slice(0, RECENT_DOCS);
  const list = (items) => items.map((i) => line(i, today)).join('\n') || '- 없음';
  return [
    '## 오늘 일정과 할 일',
    `남은 일:\n${list(open)}`,
    `끝낸 일:\n${list(done)}`,
    '## 최근 결과물',
    ...recent.map((doc) => `[${doc.created.slice(0, 10)} ${doc.type}] ${doc.title}\n${doc.body.slice(0, MAX_DOC)}`),
    ...(recent.length ? [] : ['없음']),
  ].join('\n\n');
}

async function run(name, text, signal, items, today, firstType = '') {
  const context = await buildContext(items, today, firstType);
  const data = await runSkill(name, `${text}\n\n${context}`, { signal, json: true, dates: true });
  signal.throwIfAborted(); // 그사이 카드를 닫았으면 저장하지 않는다
  return data;
}

const clean = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const savedHint = () => el('p', { className: 'hint', textContent: 'Vault에 저장했어요.' });
const heading = (textContent) => el('strong', { textContent });

// brief와 plan은 고른 일 3개와 이유라는 같은 모양이다.
// getWeather가 있으면 날씨 한 줄을, getMemo가 있으면 메모 수 한 줄을 맨 앞에 둔다.
async function pickThree({ name, slug, label, intro, request, getWeather = async () => '', getMemo = async () => '' }, text, signal) {
  const now = new Date();
  const today = dateKey(now);
  const items = await todayItems(now);
  const weatherReady = getWeather(signal);
  const nothing = async () => ({
    message: [await weatherReady, await getMemo(), '오늘 남은 일정이나 할 일이 없어요. 먼저 추가해 주세요.'].filter(Boolean).join('\n'),
  });
  if (!text && !items.open.length) return nothing(); // 고를 것이 없으면 Gemini를 부르지 않는다

  const data = await run(name, text || request, signal, items, today);
  const picks = (Array.isArray(data?.items) ? data.items : [])
    .map((i) => ({ title: clean(i?.title), reason: clean(i?.reason) }))
    .filter((i) => i.title)
    .slice(0, 3);
  if (!picks.length) {
    if (!items.open.length) return nothing();
    throw new GeminiError('retry', `${label}을(를) 만들지 못했어요. 다시 시도하세요.`);
  }

  const weather = await weatherReady;
  const memo = await getMemo();
  signal.throwIfAborted(); // 날씨를 기다리는 사이 닫았으면 저장하지 않는다
  const title = `${monthDay(now)} ${label}`;
  const file = await saveDoc({
    daily: true,
    type: name,
    slug,
    title,
    summary: picks.map((i) => i.title).join(', '),
    body: `${weather ? `## 날씨\n${weather}\n\n` : ''}${memo ? `## 메모\n${memo}\n\n` : ''}## ${intro}\n${picks.map((i, n) => `${n + 1}. ${i.title}${i.reason ? ` — ${i.reason}` : ''}`).join('\n')}`,
  });
  const view = () => {
    const rows = picks.map((i) =>
      el('li', {}, el('span', { textContent: i.title }), el('div', { className: 'hint', textContent: i.reason })),
    );
    const note = [weather, memo].filter(Boolean).map((textContent) => el('p', { textContent }));
    return el('article', { className: 'routine' }, heading(title), ...note, el('ol', {}, ...rows), savedHint());
  };
  const list = picks.map((i, n) => `${n + 1}. ${i.title}${i.reason ? ` — ${i.reason}` : ''}`).join('\n');
  const others = items.open.filter((i) => !picks.some((p) => p.title === i.title)).map((i) => line(i, today));
  const rest = others.length ? `그 밖에 남은 일\n${others.join('\n')}` : '';
  return {
    title,
    file,
    view,
    reply: [title, weather, memo, list, rest].filter(Boolean).join('\n\n'),
    speech: [weather, memo, `${intro} ${picks.length}가지예요.`, ...picks.map((i, n) => `${ORDER[n]}, ${i.title}. ${i.reason}`)].filter(Boolean).join('\n'),
  };
}

async function memoLine() {
  const count = await countMemos();
  return count ? `오늘 메모는 ${count}개예요.` : '';
}

const brief = (text, signal) =>
  pickThree(
    {
      name: 'brief',
      slug: 'morning-brief',
      label: '아침 브리핑',
      intro: '오늘 챙길 일',
      request: '오늘 아침 브리핑을 해 줘.',
      getWeather: weatherLine,
      getMemo: memoLine,
    },
    text,
    signal,
  );

const plan = (text, signal) =>
  pickThree(
    { name: 'plan', label: '계획', intro: '오늘 우선순위', request: '오늘 우선순위를 정해 줘.' },
    text,
    signal,
  );

// 남은 일마다 체크박스를 두고, 고른 것만 내일로 옮긴다.
function moveForm(open, tomorrow) {
  const boxes = open.map((item) => ({ item, box: el('input', { type: 'checkbox' }) }));
  const rows = boxes.map(({ item, box }) =>
    el('li', {}, el('label', {}, box, el('span', { textContent: [item.time, item.title].filter(Boolean).join(' ') }))),
  );
  const label = `고른 일을 내일(${dateParts(tomorrow).slice(1).join('/')})로 옮기기`;
  const button = el('button', { type: 'submit', textContent: label, disabled: true });
  const status = el('p', { className: 'error-text', hidden: true, textContent: '옮기지 못했어요. 다시 시도하세요.' });
  const form = el('form', {}, el('ul', {}, ...rows), button, status);

  form.addEventListener('change', () => (button.disabled = !boxes.some(({ box }) => box.checked)));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ids = boxes.filter(({ box }) => box.checked).map(({ item }) => item.id);
    button.disabled = true; // 두 번 눌리지 않게
    status.hidden = true;
    try {
      const count = await moveItems(ids, dateKey(tomorrow));
      const left = boxes.filter(({ box }) => !box.checked).map(({ item }) => item);
      const done = el('p', { className: 'ok-text', textContent: `${count}개를 내일로 옮겼어요.` });
      form.replaceWith(el('div', {}, done, ...(left.length ? [moveForm(left, tomorrow)] : [])));
    } catch (error) {
      console.error(error);
      status.hidden = false;
      button.disabled = false;
    }
  });
  return form;
}

async function close(text, signal) {
  const now = new Date();
  const today = dateKey(now);
  const items = await todayItems(now);
  const { open, done } = items;
  if (!open.length && !done.length) return { message: '오늘 정리할 일정이나 할 일이 없어요.' };

  const data = await run('close', text || '오늘 하루를 마감해 줘.', signal, items, today, 'plan');
  const review = clean(data?.review);
  if (!review) throw new GeminiError('retry', '하루 마감을 만들지 못했어요. 다시 시도하세요.');

  const title = `${monthDay(now)} 하루 마감`;
  const counts = `완료 ${done.length}개, 미완료 ${open.length}개`;
  const list = (entries) => entries.map((i) => line(i, today)).join('\n') || '- 없음';
  const file = await saveDoc({
    daily: true,
    type: 'close',
    title,
    summary: counts,
    body: `## 완료\n${list(done)}\n\n## 미완료\n${list(open)}\n\n## 돌아보기\n${review}`,
  });

  const tomorrow = new Date(now.getTime() + DAY_MS);
  return {
    title,
    file,
    view: () =>
      el(
        'article',
        { className: 'routine' },
        heading(title),
        el('p', { textContent: review }),
        el('h3', { textContent: `완료 ${done.length}` }),
        el('div', { textContent: list(done) }),
        el('h3', { textContent: `미완료 ${open.length}` }),
        open.length ? moveForm(open, tomorrow) : el('div', { textContent: '- 없음' }),
        savedHint(),
      ),
    reply: [title, review, `완료\n${list(done)}`, `미완료\n${list(open)}`].join('\n\n'),
    speech: `오늘은 ${counts}예요.\n${review}`,
  };
}

// 실행한 시각을 남겨 하루 리듬 배지가 '완료'로 바뀐다. 일정이 없어 저장한 문서가 없어도 실행한 것이다.
const recorded = (name, routine) => async (text, signal) => {
  const result = await routine(text, signal);
  if (!signal.aborted) await update('rhythmRuns', (runs) => ({ ...runs, [name]: Date.now() }));
  return result;
};

export const ROUTINES = { brief: recorded('brief', brief), plan: recorded('plan', plan), close: recorded('close', close), weekly };
