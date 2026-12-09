// 저장 목록 팝업: 저장한 링크(세션)·단어·메모를 AI CMD 바에 붙여 보여 준다. 새 탭과 떠 있는 창·사이드 패널이 함께 쓴다.
// 열어도 음성으로 읽지 않는다. 모양은 css/list-popup.css에 있다.
import { onChange } from './storage.js';
import { deleteSession, listSessions, onSessionsChange, openSession, removeTab } from './sessions.js';
import { findWords } from './words.js';
import { listDocs } from './vault.js';
import { memoText } from './memo.js';
import { onReading, readLabel, wordButton } from './reader.js';
import { openSite } from './sites.js';
import { trashButton } from './vault-delete.js';
import { el, faviconUrl } from './utils.js';

const CONFIRM_MS = 3000;

const isWeb = (url) => /^https?:\/\//i.test(url ?? '');
const flat = (text) => text.toLowerCase().replace(/\s+/g, '');

// ── 종류마다: 읽기, 찾을 글, 저장한 날짜, 줄 만들기 ──

// 실패하면 다시 누를 수 있게 한다.
function button(label, name, run, className = '') {
  const node = el('button', {
    type: 'button',
    className,
    textContent: label,
    'aria-label': `${name} ${label}`,
    onclick: async () => {
      node.disabled = true;
      try {
        await run(node);
      } catch (e) {
        console.error(e);
        node.textContent = '실패 · 다시 시도';
      }
      node.disabled = false;
    },
  });
  return node;
}

// 세션은 되돌릴 수 없으므로 두 번 눌러야 지운다.
function deleteSessionButton(session) {
  const { name } = session;
  let sure = false;
  return button('삭제', `${name} 세션`, (node) => {
    if (sure) return deleteSession(session);
    sure = true;
    node.textContent = '한 번 더 누르면 삭제';
    setTimeout(() => {
      sure = false;
      node.textContent = '삭제';
    }, CONFIRM_MS);
  }, 'danger');
}

function sourceLink(url) {
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: new URL(url).hostname });
}

function siteRow(session, tab) {
  const { title, url } = tab;
  const icon = el('img', { src: faviconUrl(url), alt: '', width: 16, height: 16 });
  const link = el('a', { className: 'title', href: url, title: url, target: '_blank', rel: 'noopener noreferrer' }, icon, el('span', { textContent: title }));
  // 그냥 누르면 설정(지금 탭·새 탭)대로, Ctrl·가운데 버튼은 크롬이 하던 대로 연다.
  link.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    openSite(title, url);
  });
  return el('li', {}, link, button('열기', title, () => openSite(title, url)), button('삭제', title, () => removeTab(session, tab)));
}

function sessionRow(session, matches) {
  const { name } = session;
  const all = session.tabs.filter((t) => isWeb(t.url));
  // 세션 이름으로 찾았으면 모두, 아니면 맞는 사이트만 보여 준다.
  const found = all.filter((t) => matches(`${name} ${t.title} ${t.url}`));
  const tabs = matches(name) || !found.length ? all : found;
  return el(
    'li',
    { className: 'list-group' },
    el(
      'div',
      { className: 'list-line' },
      el('strong', { className: 'title', textContent: name }),
      el('span', { className: 'hint', textContent: `사이트 ${all.length}개` }),
      button('모두 열기', `${name} 세션`, () => openSession(session)),
      deleteSessionButton(session),
    ),
    el('ul', {}, ...tabs.map((tab) => siteRow(session, tab))),
  );
}

function wordRow(item) {
  const { word, meaning, pos } = item;
  const text = el('span', { className: 'title' }, el('strong', { textContent: word }), ` ${pos ? `(${pos}) ` : ''}${meaning}`);
  return el('li', {}, text, wordButton(word), trashButton('words', item));
}

const openMemos = new Set(); // 전체 내용을 펼친 메모

function memoRow(doc) {
  const key = doc.file + doc.created;
  const text = el('button', { type: 'button', className: 'list-memo', textContent: memoText(doc), title: '눌러서 전체 내용 보기' });
  const render = () => text.setAttribute('aria-expanded', String(openMemos.has(key)));
  text.addEventListener('click', () => {
    if (!openMemos.delete(key)) openMemos.add(key);
    render();
  });
  render();
  const info = el('span', { className: 'hint', textContent: doc.created.slice(0, 10) });
  return el('li', {}, info, text, ...(isWeb(doc.source) ? [sourceLink(doc.source)] : []), trashButton('docs', doc));
}

const KINDS = {
  sessions: {
    label: 'SESSIONS',
    name: '링크',
    load: listSessions,
    text: (s) => [s.name, ...s.tabs.flatMap((t) => [t.title, t.url])].join(' '),
    day: () => '',
    row: sessionRow,
    empty: '저장한 링크가 없어요. "지금 탭 저장해줘"라고 해 보세요.',
  },
  words: {
    label: 'WORDS',
    name: '단어',
    load: () => findWords(),
    text: (w) => `${w.word} ${w.meaning}`,
    day: (w) => w.saved,
    row: wordRow,
    empty: '저장한 단어가 없어요. 번역 결과의 [☆ 저장]을 누르면 여기에 모여요.',
  },
  memo: {
    label: 'MEMO',
    name: '메모',
    load: async () => (await listDocs()).filter((doc) => doc.type === 'memo'),
    text: (doc) => `${memoText(doc)} ${doc.source ?? ''}`,
    day: (doc) => doc.created.slice(0, 10),
    row: memoRow,
    empty: '저장한 메모가 없어요. "메모: 우유 사기"처럼 적어 보세요.',
  },
};

// ── 팝업 ──

const form = document.querySelector('#search-form');
const chips = Object.entries(KINDS).map(([kind, { name }]) => el('button', { type: 'button', textContent: name, onclick: () => openList({ kind }) }));
const period = el('button', {
  type: 'button',
  className: 'list-period',
  title: '날짜 조건 빼기',
  onclick: () => {
    from = to = '';
    draw();
    search.focus();
  },
});
const label = el('span', { className: 'list-label' });
const search = el('input', { type: 'search', 'aria-label': '저장 목록에서 찾기', oninput: draw });
const list = el('ul', { className: 'list-rows' });
const popup = el(
  'section',
  { id: 'list-popup', hidden: true, 'aria-label': '저장 목록' },
  el('div', { className: 'list-chips' }, ...chips, period),
  el('div', { className: 'list-head' }, label, search),
  list,
);

let kind = 'sessions';
let items = [];
let from = '';
let to = '';

// 낱말이 모두 든 것을 찾고, 하나도 없으면 하나라도 든 것을 찾는다.
function filter() {
  const { text, day } = KINDS[kind];
  const words = search.value.split(/\s+/).map(flat).filter(Boolean);
  const inPeriod = items.filter((i) => (!from || day(i) >= from) && (!to || day(i) <= to));
  const has = (value, word) => flat(value).includes(word);
  const all = (value) => words.every((w) => has(value, w));
  const some = (value) => words.some((w) => has(value, w));
  const found = inPeriod.filter((i) => all(text(i)));
  return found.length ? { found, matches: all } : { found: inPeriod.filter((i) => some(text(i))), matches: some };
}

function draw() {
  const { row, empty, name } = KINDS[kind];
  const { found, matches } = filter();
  search.placeholder = `${name} ${items.length}개에서 찾기`;
  period.textContent = `${from === to ? from : `${from} ~ ${to}`} ✕`;
  period.hidden = !from && !to;
  const none = el('li', { className: 'hint', textContent: items.length ? `찾는 ${name}가 없어요.` : empty });
  list.replaceChildren(...(found.length ? found.map((item) => row(item, matches)) : [none]));
}

async function load() {
  const now = kind;
  const loaded = await KINDS[now].load();
  if (now !== kind || popup.hidden) return; // 그사이 종류를 바꾸거나 닫았다
  items = loaded;
  draw();
}

// filter: text는 검색칸에 넣을 낱말, from·to는 저장한 날짜의 범위
export async function openList({ kind: next, text = '', from: start = '', to: end = '' }) {
  kind = next;
  [from, to] = [start, end];
  items = [];
  openMemos.clear();
  search.value = text;
  label.textContent = KINDS[kind].label;
  Object.keys(KINDS).forEach((name, i) => chips[i].setAttribute('aria-pressed', String(name === kind)));
  list.replaceChildren();
  popup.hidden = false;
  search.focus();
  await load();
  list.scrollTop = 0;
}

export function closeList() {
  if (popup.hidden) return;
  const focused = popup.contains(document.activeElement);
  popup.hidden = true;
  list.replaceChildren();
  if (focused) document.querySelector('#search-input').focus();
}

export function initList() {
  if (document.body.classList.contains('mini')) form.after(popup);
  else form.before(popup);

  const reload = (changed) => !popup.hidden && kind === changed && load();
  onSessionsChange(() => reload('sessions'));
  onChange('vault', () => reload('memo'));
  // 단어장은 설정 안에 있어, 다른 설정이 바뀔 때는 다시 그리지 않는다.
  onChange('settings', (now, before) => JSON.stringify(now.words) !== JSON.stringify(before.words) && reload('words'));
  onReading(() => {
    for (const node of list.querySelectorAll('.read')) node.textContent = readLabel(node.dataset.key);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) closeList();
  });
  // 되돌리기 안내와 음성 정지는 목록을 보면서 누른다.
  document.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && !e.target.closest?.('#list-popup, #undo, #voice-pill, dialog')) closeList();
  });
}
