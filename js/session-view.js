// F25 session 스킬: 문장을 읽어 지금 보는 탭을 저장하고, 열고, 목록을 보여 준다.
import { runSkill } from './router.js';
import { addTabs, currentTab, deleteSession, listSessions, onSessionsChange, openSession, removeTab, sameName, timeLabel } from './sessions.js';
import { showResponse } from './response.js';
import { el } from './utils.js';

const NONE = '저장한 세션이 없어요. "지금 탭 저장해줘"라고 해 보세요.';
const heading = (list) => (list.length ? `저장한 세션 ${list.length}개` : NONE);

// 누르는 동안 막고, 실패하면 다시 누를 수 있게 한다.
function rowButton(label, name, run) {
  const button = el('button', {
    type: 'button',
    textContent: label,
    'aria-label': `${name} ${label}`,
    onclick: async () => {
      button.disabled = true;
      try {
        await run();
        button.textContent = label;
      } catch (e) {
        console.error(e);
        button.textContent = '실패 · 다시 시도';
      }
      button.disabled = false;
    },
  });
  return button;
}

function tabRow(session, tab) {
  const { title, url } = tab;
  return el(
    'li',
    {},
    el('span', { className: 'title', textContent: title, title: url }),
    rowButton('빼기', `${title} 탭`, () => removeTab(session, tab)),
  );
}

function row(session) {
  const { name, at, tabs } = session;
  const info = el('div', { className: 'hint', textContent: `탭 ${tabs.length}개 · ${timeLabel(at)}` });
  return el(
    'li',
    {},
    el(
      'div',
      { className: 'session-head' },
      el('div', { className: 'title' }, el('strong', { textContent: name }), info),
      rowButton('열기', `${name} 세션`, () => openSession(session)),
      rowButton('삭제', `${name} 세션`, () => deleteSession(session)),
    ),
    el('ul', {}, ...tabs.map((tab) => tabRow(session, tab))),
  );
}

let draw = null; // 마지막으로 연 목록을 다시 그리는 함수

function listView(top, list) {
  const head = el('div', { textContent: top });
  const rows = el('ul', { className: 'sessions' }, ...list.map(row));
  if (!draw) onSessionsChange(() => draw());
  draw = async () => {
    const now = await listSessions();
    head.textContent = heading(now);
    rows.replaceChildren(...now.map(row));
  };
  return { title: '세션 목록', message: el('div', {}, head, rows), speech: top, keepOpen: true };
}

// 떠 있는 창의 [+ 세션에 추가]도 쓴다.
export async function save(wanted, tab, pickedId) {
  if (!tab) return { message: '저장할 탭이 없어요. 웹페이지(http·https)를 보다가 다시 말해 주세요.', error: true };
  const { name, count, added } = await addTabs(wanted || `세션 ${timeLabel(Date.now())}`, [tab], pickedId);
  if (!added) return { message: `'${name}' 세션에 이미 있어요.\n${tab.title}`, speech: `${name} 세션에 이미 있어요.` };
  return { message: `'${name}' 세션에 저장했어요. (탭 ${count}개)\n${tab.title}`, speech: `${name} 세션에 저장했어요.` };
}

export async function session(text, signal) {
  const [sessions, tab] = await Promise.all([listSessions(), currentTab()]); // 기다리는 동안 다른 탭으로 옮겨도 말할 때 보던 탭을 쓴다
  const names = sessions.map((s, i) => `${i + 1}. ${s.name}`).join('\n') || '(없음)';
  // 탭의 제목과 주소는 Gemini에 보내지 않는다.
  const data = await runSkill('session', text, { signal, json: true, context: `## 저장한 세션\n${names}` });
  signal.throwIfAborted(); // 그사이 카드를 닫았으면 아무것도 하지 않는다

  const name = typeof data?.name === 'string' ? data.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
  if (data?.action === 'save') return save(name, tab);
  if (data?.action === 'list') return { list: { kind: 'sessions', text: name } };
  if (data?.action !== 'open' && data?.action !== 'delete') {
    return { message: '"지금 탭 저장해줘", "과제 세션 열어줘", "세션 목록"처럼 적어 주세요.', error: true };
  }

  // 말한 이름과 똑같은 세션이 있으면 먼저 고른다.
  const picked = sessions.find((s) => name && sameName(s.name, name)) ?? sessions[data.number - 1];
  if (!picked) return { ...listView(sessions.length ? '어떤 세션인지 찾지 못했어요.' : NONE, sessions), error: true };
  if (data.action === 'open') {
    if (!picked.tabs.length) return { message: `'${picked.name}' 세션에 저장한 사이트가 없어요.`, error: true };
    await openSession(picked);
    return { message: `'${picked.name}' 세션의 탭 ${picked.tabs.length}개를 새 창에서 열었어요.` };
  }
  const remove = async () => {
    await deleteSession(picked);
    showResponse(`'${picked.name}' 세션을 지웠어요.`);
  };
  return {
    message: `'${picked.name}' 세션을 지울까요? (탭 ${picked.tabs.length}개 · ${timeLabel(picked.at)})`,
    action: { actionLabel: '삭제', onClick: remove },
    keepOpen: true,
  };
}
