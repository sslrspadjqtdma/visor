// 일상 명령 (새 탭 AI CMD·미니 HUD): js/daily.js의 처리를 로컬 저장소로 실행하고 결과 카드로 보여 준다. AI 0회.
// 지출은 storage 'expenses'(Workers 연동 중이면 /sync로 D1 expenses와 주고받아 폰 봇과 같은 목록), 타이머는 F22 리마인더로 울리고 카드에서 남은 시간을 센다.
// 비밀번호는 카드에만 보여 주고 [복사]만 둔다. 저장·폰 전송·피드·읽기·콘솔 기록을 하지 않는다(private).
import { get, update } from './storage.js';
import { cancelReminders } from './reminders.js';
import { viewedTab } from './sessions.js';
import { countText, makePassword, readDaily, runDaily } from './daily.js';
import { el } from './utils.js';

const flat = (v) => String(v ?? '').toLowerCase().replace(/[\s·._-]+/g, '');

// 로컬 저장소로 하는 일상 명령. 폰 명령을 PC에서 처리할 때(js/phone.js)도 쓴다.
export const dailyIo = {
  addExpense: async (item) => (await update('expenses', (list) => [...list, item]), item),
  listExpenses: async (from, to) => (await get('expenses')).filter((e) => e.date >= from && e.date <= to),
  // 오늘부터 가장 가까운, 제목에 그 말이 든 일정
  findSchedule: async (name, today) =>
    (await get('schedules'))
      .filter((s) => s.date >= today && flat(s.title).includes(flat(name)) && flat(name))
      .sort((a, b) => a.date.localeCompare(b.date))[0] ?? null,
  addTimer: async ({ title, at }) => {
    const id = crypto.randomUUID();
    await update('reminders', (list) => [...list, { id, title, at }]); // 울리는 일은 서비스 워커(reminder-alarm.js)
    return { id, at };
  },
};

export const isDaily = (text) => Boolean(readDaily(text));

const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

// 남은 시간을 1초마다 그리는 카드. 끝나면 "시간이에요"(소리·알림은 리마인더가 낸다).
function timerView(text, { at, label }) {
  const left = el('div', { className: 'timer-left', textContent: clock(at - Date.now()) });
  const view = el('div', { className: 'timer-card' }, el('div', { textContent: text }), left);
  const tick = setInterval(() => {
    if (!view.isConnected) return clearInterval(tick);
    const ms = at - Date.now();
    left.textContent = ms > 0 ? clock(ms) : `${label === '타이머' ? '' : `${label} `}시간이에요.`;
    if (ms <= 0) clearInterval(tick);
  }, 1000);
  return view;
}

function linksView(text, links) {
  return el(
    'div',
    {},
    el('div', { textContent: text }),
    el('ul', { className: 'evidence' }, ...links.map((l) => el('li', {}, el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', textContent: l.label })))),
  );
}

function passwordView(length) {
  const pw = makePassword(length);
  const box = el('code', { className: 'password-text', textContent: pw });
  const copy = el('button', { type: 'button', className: 'search-more', textContent: '복사' });
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(pw).catch(() => {}); // VISOR 복사 기록(clipHistory)에는 넣지 않는다
    copy.textContent = '복사했어요';
  });
  return el('div', {}, el('div', { textContent: `${[...pw].length}자리 비밀번호예요. 저장하지 않으니 바로 복사해 쓰세요.` }), box, ' ', copy);
}

// 고른 글(지금 탭, 모든 프레임) → 없으면 마지막 복사 → 없으면 명령 뒤에 붙인 글("글자 수 세줘: 안녕")
async function countSource(text) {
  const inline = text.match(/[:：]\s*([\s\S]+)$/)?.[1] ?? text.match(/["“'‘]([\s\S]+)["”'’]/)?.[1];
  if (inline) return { from: '입력한 글', body: inline };
  const tab = await viewedTab();
  if (tab) {
    const results = await chrome.scripting
      .executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => String(getSelection?.() ?? '') })
      .catch(() => []);
    const picked = results.map((r) => r.result).find((s) => typeof s === 'string' && s.trim());
    if (picked) return { from: '고른 글', body: picked };
  }
  const [last] = await get('clipHistory');
  if (last?.text) return { from: '마지막으로 복사한 글', body: last.text };
  return null;
}

// → actions.js 결과 모양 { message, speech, error, keepOpen, action, private }
export async function runDailyHud(text) {
  const cmd = readDaily(text);
  if (cmd.kind === 'password') {
    const length = Number(text.match(/(\d{1,3})\s*(?:자리|자|글자)/)?.[1]) || 16;
    return { message: passwordView(length), speech: '', keepOpen: true, private: true };
  }
  if (cmd.kind === 'count') {
    const source = await countSource(text);
    if (!source) return { message: '셀 글이 없어요. 웹페이지에서 글을 고르거나 복사한 뒤 다시 말해 주세요. "글자 수 세줘: 세어 볼 글"처럼 붙여도 돼요.', error: true, private: true };
    const { all, noSpace, words, lines } = countText(source.body);
    const lines2 = [`${source.from}: 공백 포함 ${all.toLocaleString('ko-KR')}자, 공백 제외 ${noSpace.toLocaleString('ko-KR')}자`, `단어 ${words}개, 줄 ${lines}개`];
    return { message: lines2.join('\n'), speech: lines2[0], private: true }; // 글 내용은 피드에 남기지 않는다
  }
  const result = await runDaily(text, dailyIo);
  if (result.timer) {
    const { id } = result.timer;
    return {
      message: timerView(result.text, result.timer),
      speech: result.text,
      keepOpen: true,
      action: { actionLabel: '타이머 취소', doneLabel: '취소했어요', onClick: () => cancelReminders([id]) },
    };
  }
  if (result.links) return { message: linksView(result.text, result.links), speech: result.text, keepOpen: true };
  if (result.undo) {
    const id = result.undo;
    return { message: result.text, action: { actionLabel: '되돌리기', doneLabel: '지웠어요', onClick: () => update('expenses', (list) => list.filter((e) => e.id !== id)) } };
  }
  return { message: result.text, error: Boolean(result.error) };
}
