// AI CMD 브라우저 명령: 방문 기록 검색(history)·닫은 탭 되살리기(reopen)·다운로드 찾기/열기/폴더(download)·이 페이지 읽기(read)·
// 두 탭 좌우 나란히(split)·탭 그룹 묶기/접기/펴기/풀기(group)·AI 남은 한도(quota). 결과는 카드(actions.js가 부른다).
// 라우터가 args를 채우면 Gemini를 더 부르지 않는다. 방문 기록·다운로드·탭 제목은 Gemini에 보내지 않는다(라우터에는 사용자가 친 문장만 간다).
import { get } from './storage.js';
import { viewedTab } from './sessions.js';
import { findTabs } from './tab-tidy.js';
import { siteHost } from './site-list.js';
import { recentTabs } from './tab-history.js';
import { callStats, isSpent } from './vitals-data.js';
import { el } from './utils.js';

const DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS = 90; // 크롬 방문 기록은 90일
const MAX_ROWS = 20;
const MAX_READ = 20000; // 읽어 줄 본문 글자 수
const fail = (message) => ({ message, error: true });
const flat = (v) => String(v ?? '').toLowerCase().replace(/[\s·._-]+/g, '');
const isWeb = (url) => /^https?:\/\//i.test(url ?? '');
const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
// 라우터가 읽은 낱말이 문장에 그대로 있을 때만 쓴다(지어낸 말 막기).
const picked = (text, value) => (typeof value === 'string' && value.trim() && flat(text).includes(flat(value)) ? value.trim().slice(0, 60) : '');
const when = (at) => new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// "유튜브"처럼 사이트 목록 이름·별칭이면 그 호스트(youtube.com)의 탭, 아니면 제목·주소로 찾는다(js/tab-tidy.js findTabs).
const tabsNamed = (name) => findTabs(name);

// 한 줄: 제목(누르면 연다)과 작은 글씨
// 서비스 워커(폰 명령을 PC에서 처리, js/phone.js)에는 화면이 없어 카드 대신 글로 만든다.
const plain = () => typeof document === 'undefined';
const linkRow = (title, url, hint) =>
  plain()
    ? `- ${title || url} · ${hint}\n  ${url}`
    : el('li', {}, el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: title || url, title: url }), el('span', { className: 'hint', textContent: ` · ${hint}` }));
const listCard = (heading, rows, extra = []) =>
  plain() ? [heading, ...rows].join('\n') : el('div', {}, el('div', { textContent: heading }), el('ul', { className: 'evidence' }, ...rows), ...extra);

// ── 방문 기록 ── args { query, start, end }: start일 전부터 end일 전까지(0=오늘). 말하지 않았으면 문장에서 읽고, 없으면 최근 30일.
const DATE_WORDS = /오늘|어제|그저께|그제|지난\s*주|이번\s*주|지난\s*달|한\s*달|일주일|\d+\s*일\s*(?:전|동안)|최근\s*\d+\s*일/g;

function readRange(text, args) {
  const n = (v) => (Number.isInteger(Number(v)) && v !== null && v !== '' ? Math.min(MAX_DAYS, Math.max(0, Number(v))) : null);
  let [start, end] = [n(args?.start), n(args?.end)];
  if (start === null) {
    const ago = text.match(/(\d+)\s*일\s*전/);
    const span = text.match(/(?:최근\s*)?(\d+)\s*일\s*동안|최근\s*(\d+)\s*일/);
    if (/오늘/.test(text)) [start, end] = [0, 0];
    else if (/어제/.test(text)) [start, end] = [1, 1];
    else if (/그저께|그제/.test(text)) [start, end] = [2, 2];
    else if (ago) [start, end] = [Number(ago[1]), Number(ago[1])];
    else if (span) [start, end] = [Number(span[1] ?? span[2]), 0];
    else if (/이번\s*주/.test(text)) [start, end] = [(new Date().getDay() + 6) % 7, 0];
    else if (/지난\s*주|일주일/.test(text)) [start, end] = [7, 0];
    else [start, end] = [30, 0];
    start = Math.min(MAX_DAYS, start);
  }
  end = Math.min(end ?? 0, start);
  return { start, end };
}

const rangeLabel = ({ start, end }) =>
  start === 0 ? '오늘' : start === end ? (start === 1 ? '어제' : `${start}일 전`) : `최근 ${start}일`;

export async function history(text, signal, args) {
  const query =
    picked(text, args?.query) ||
    text
      .replace(DATE_WORDS, ' ')
      .replace(/\s*(?:을|를)?\s*(?:찾아|검색|보여|알려|뭐)[\s\S]*$/, '')
      .replace(/(?:^|\s)(?:내가|본|봤던|보던|방문한|방문했던|들어간|갔던|열었던|들어갔던|방문\s*기록에서|방문\s*기록|기록에서|기록|페이지|사이트|영상|글|기사|에|에서)(?=\s|$)/g, ' ')
      .replace(/(?:에서|에)$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  const range = readRange(text, args);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const startTime = today.getTime() - range.start * DAY;
  const endTime = today.getTime() - range.end * DAY + DAY;
  const found = await chrome.history.search({ text: siteHost(query) || query, startTime, endTime, maxResults: 300 }); // 기록 검색은 제목과 주소를 본다
  signal.throwIfAborted();
  const web = found.filter((h) => isWeb(h.url)).sort((a, b) => b.lastVisitTime - a.lastVisitTime);
  const what = query ? `'${query}' ` : '';
  if (!web.length) return { message: `${rangeLabel(range)} ${what}방문 기록이 없어요.` };
  const heading = `${rangeLabel(range)} ${what}방문 기록 ${web.length}개${web.length > MAX_ROWS ? ` (최근 ${MAX_ROWS}개)` : ''}. 누르면 새 탭으로 열어요.`;
  const rows = web.slice(0, MAX_ROWS).map((h) => linkRow(h.title, h.url, `${when(h.lastVisitTime)} · ${hostOf(h.url)}`));
  return { message: listCard(heading, rows), speech: heading.split('.')[0], keepOpen: true };
}

// ── 닫은 탭 되살리기 ── args { query, count }. 최근 닫은 탭(창은 그 안의 탭)에서 이름이 맞는 것을 count개(기본 1) 다시 연다.
export async function reopen(text, signal, args) {
  const query = picked(text, args?.query);
  const asked = Number(args?.count) || Number(text.match(/(\d+)\s*개/)?.[1]) || (/모두|전부|다\s*(?:열어|살려|되살려)/.test(text) ? 10 : 1);
  const count = Math.min(10, Math.max(1, asked));
  const recent = await chrome.sessions.getRecentlyClosed({ maxResults: 25 });
  const tabsOf = (entry) => (entry.tab ? [entry.tab] : (entry.window?.tabs ?? []));
  const host = siteHost(query);
  const fits = (entry) => tabsOf(entry).some((t) => isWeb(t.url) && (!query || flat(t.title).includes(flat(query)) || flat(t.url).includes(flat(query)) || (host && hostOf(t.url).endsWith(host))));
  const chosen = recent.filter(fits).slice(0, count);
  if (!chosen.length) return { message: query ? `최근 닫은 탭에서 '${query}'을(를) 찾지 못했어요.` : '최근에 닫은 웹페이지 탭이 없어요.' };
  const opened = [];
  for (const entry of chosen) {
    signal.throwIfAborted();
    const id = entry.tab?.sessionId ?? entry.window?.sessionId;
    const done = await chrome.sessions.restore(id).catch(() => null);
    if (done) opened.push(...tabsOf(entry).filter((t) => isWeb(t.url)));
  }
  if (!opened.length) return fail('닫은 탭을 다시 열지 못했어요. 크롬 메뉴의 최근 닫은 탭에서 열어 주세요.');
  const heading = `닫은 탭 ${opened.length}개를 다시 열었어요.`;
  return { message: [heading, ...opened.slice(0, MAX_ROWS).map((t) => `- ${t.title || t.url}`)].join('\n'), speech: heading };
}

// ── 다운로드 ── args { action: find|open|folder, query }. 열기는 크롬이 사용자 클릭을 요구할 수 있어 실패하면 [열기] 버튼을 둔다.
const fileName = (path) => path.split(/[\\/]/).pop();
const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`);

// 크롬이 사용자 클릭 없이 열기를 막으면 바로 예외를 던질 수 있어 Promise로 감싼다.
const openFile = (id) => Promise.resolve().then(() => chrome.downloads.open(id));

function downloadRow(item) {
  if (plain()) return `- ${fileName(item.filename)} · ${when(item.startTime)} · ${sizeText(item.fileSize || item.totalBytes || 0)}`;
  const open = el('button', { type: 'button', textContent: '열기' });
  const folder = el('button', { type: 'button', textContent: '폴더' });
  open.addEventListener('click', () => openFile(item.id).catch((e) => (open.textContent = `열지 못함: ${e.message}`)));
  folder.addEventListener('click', () => chrome.downloads.show(item.id));
  const hint = el('span', { className: 'hint', textContent: ` · ${when(item.startTime)} · ${sizeText(item.fileSize || item.totalBytes || 0)}` });
  return el('li', {}, el('span', { textContent: fileName(item.filename), title: item.filename }), hint, ' ', open, ' ', folder);
}

export async function download(text, signal, args) {
  const action = ['find', 'open', 'folder'].includes(args?.action) ? args.action : /폴더/.test(text) ? 'folder' : /열어|실행/.test(text) ? 'open' : 'find';
  const query =
    picked(text, args?.query) ||
    text
      .replace(/(?:최근|방금|아까|어제|오늘)\s*/g, '')
      .replace(/\s*(?:을|를)?\s*(?:다운로드|다운|받은|내려받은)[\s\S]*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  if (action === 'folder' && !query) {
    chrome.downloads.showDefaultFolder();
    return { message: '다운로드 폴더를 열었어요.' };
  }
  const items = (await chrome.downloads.search({ ...(query && { query: [query] }), orderBy: ['-startTime'], limit: 100 })).filter((d) => d.state === 'complete' && d.exists !== false && d.filename);
  signal.throwIfAborted();
  if (!items.length) return { message: query ? `'${query}' 다운로드를 찾지 못했어요. 지웠거나 옮긴 파일은 보이지 않아요.` : '다운로드한 파일이 없어요.' };
  const [first] = items;
  if (action === 'folder') {
    chrome.downloads.show(first.id);
    return { message: `파일이 있는 폴더를 열었어요.\n${fileName(first.filename)}` };
  }
  if (action === 'open') {
    const opened = await openFile(first.id).then(
      () => true,
      () => false,
    );
    if (opened) return { message: `파일을 열었어요.\n${fileName(first.filename)}` };
  }
  const shown = items.slice(0, 10);
  const heading = action === 'open' ? '바로 열지 못했어요. [열기]를 눌러 주세요.' : `${query ? `'${query}' ` : '최근 '}다운로드 ${items.length}개${items.length > shown.length ? ` (최근 ${shown.length}개)` : ''}`;
  return { message: listCard(heading, shown.map(downloadRow)), speech: heading, keepOpen: true };
}

// ── 이 페이지 읽기 ── 지금 보는 탭의 HTML을 받아 Readability로 본문만 뽑아 읽는다(AI 0회). 설정 '자동 읽기'가 꺼져 있어도 읽는다.
export async function read(text, signal) {
  const tab = await viewedTab();
  if (!tab) return fail('읽을 웹페이지가 없어요. 웹페이지를 보다가 다시 말해 주세요.');
  const [{ result: html } = {}] = await chrome.scripting
    .executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => document.documentElement.outerHTML })
    .catch(() => []);
  signal.throwIfAborted();
  if (!html) return fail('이 페이지는 읽을 수 없어요. 크롬이 막는 페이지(chrome://·웹 스토어 등)예요.');
  const doc = new DOMParser().parseFromString(html, 'text/html'); // 스크립트는 실행되지 않는다
  let article = null;
  try {
    article = globalThis.Readability ? new globalThis.Readability(doc).parse() : null;
  } catch (e) {
    console.warn('본문 추출:', e.message);
  }
  const body = (article?.textContent ?? doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (body.length < 50) return fail('이 페이지에서 읽을 본문을 찾지 못했어요.');
  const title = article?.title || tab.title || hostOf(tab.url);
  const cut = body.length > MAX_READ;
  const speech = `${title}. ${body.slice(0, MAX_READ)}`;
  const message = el(
    'div',
    {},
    el('div', { textContent: `본문을 읽고 있어요. ${title}` }),
    el('div', { className: 'answer-source hint', textContent: `${body.slice(0, 200)}…` }),
    el('div', { className: 'answer-source hint', textContent: `${Math.round(body.length / 100) / 10}천 자${cut ? `, 앞 ${MAX_READ / 1000}천 자만 읽어요` : ''}. 멈추려면 [정지]를 누르세요.` }),
  );
  return { title: `읽기: ${title}`, message, speech, alwaysRead: true, keepOpen: true };
}

// ── 두 탭 좌우 나란히 ── args { left, right }: 탭 이름. 없으면 지금 탭(왼쪽)과 직전 탭(오른쪽). 탭이 여러 개인 창에서는 새 창으로 떼어 낸다.
async function otherTab(exclude) {
  const { id: windowId } = await chrome.windows.getCurrent();
  for (const id of await recentTabs(windowId)) {
    if (exclude.includes(id)) continue;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab && isWeb(tab.url)) return tab;
  }
  const tabs = (await chrome.tabs.query({})).filter((t) => isWeb(t.url) && !exclude.includes(t.id));
  return tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0] ?? null;
}

async function place(tab, bounds) {
  const alone = (await chrome.tabs.query({ windowId: tab.windowId })).length === 1;
  if (!alone) return chrome.windows.create({ tabId: tab.id, type: 'normal', focused: true, ...bounds });
  await chrome.windows.update(tab.windowId, { state: 'normal' }); // 최대화·전체 화면이면 크기를 바꿀 수 없다
  return chrome.windows.update(tab.windowId, { ...bounds, focused: true });
}

// 화면 크기: 페이지면 screen, 서비스 워커(폰 명령)면 맨 앞 창을 최대화해 본 크기
async function screenArea() {
  if (typeof window !== 'undefined' && window.screen) return window.screen;
  let win = await chrome.windows.getLastFocused();
  if (win.state !== 'maximized') {
    await chrome.windows.update(win.id, { state: 'maximized' });
    await new Promise((r) => setTimeout(r, 300)); // 최대화가 끝난 크기를 읽는다
    win = await chrome.windows.get(win.id);
  }
  const { left, top, width, height } = win;
  return { availLeft: left, availTop: top, availWidth: width, availHeight: height };
}

export async function split(text, signal, args) {
  const named = async (value) => {
    const name = picked(text, value);
    return name ? ((await tabsNamed(name))[0] ?? { missing: name }) : null;
  };
  let [left, right] = [await named(args?.left), await named(args?.right)];
  const missing = [left, right].find((t) => t?.missing);
  if (missing) return fail(`'${missing.missing}' 탭을 찾지 못했어요.`);
  left ??= await viewedTab();
  if (!left) return fail('나란히 놓을 웹페이지 탭이 없어요.');
  right ??= await otherTab([left.id]);
  if (!right || right.id === left.id) return fail('나란히 놓을 다른 탭이 없어요. 두 탭의 이름을 함께 말해 주세요. 예: 유튜브랑 노션 나란히 놔줘');
  signal.throwIfAborted();
  const { availLeft = 0, availTop = 0, availWidth, availHeight } = await screenArea();
  const half = Math.floor(availWidth / 2);
  await place(left, { left: availLeft, top: availTop, width: half, height: availHeight });
  await place(right, { left: availLeft + half, top: availTop, width: availWidth - half, height: availHeight });
  const lines = ['두 탭을 좌우로 나란히 놓았어요.', `왼쪽: ${left.title || left.url}`, `오른쪽: ${right.title || right.url}`];
  return { message: lines.join('\n'), speech: lines[0] };
}

// ── 탭 그룹 ── args { action: group|collapse|expand|ungroup, query, name }
const COLORS = ['blue', 'green', 'purple', 'orange', 'cyan', 'pink', 'yellow', 'red'];

async function groupsNamed(query) {
  const all = await chrome.tabGroups.query({});
  return query ? all.filter((g) => flat(g.title).includes(flat(query))) : all;
}

export async function group(text, signal, args) {
  const action = ['group', 'collapse', 'expand', 'ungroup'].includes(args?.action)
    ? args.action
    : /접어|접기|닫아/.test(text)
      ? 'collapse'
      : /펴|펼쳐|열어/.test(text)
        ? 'expand'
        : /풀어|해제|없애/.test(text)
          ? 'ungroup'
          : 'group';
  const query = picked(text, args?.query) || (action === 'group' ? text.replace(/\s*(?:탭|창)?\s*(?:들)?\s*(?:을|를)?\s*(?:그룹|묶어|하나로)[\s\S]*$/, '').trim() : '');
  if (action !== 'group') {
    const groups = (await groupsNamed(query)).filter((g) => action !== 'collapse' || !g.collapsed).filter((g) => action !== 'expand' || g.collapsed);
    if (!groups.length) return { message: query ? `'${query}' 탭 그룹이 없어요.` : action === 'ungroup' ? '탭 그룹이 없어요.' : `${action === 'collapse' ? '접을' : '펼' } 탭 그룹이 없어요.` };
    for (const g of groups) {
      if (action === 'ungroup') {
        const ids = (await chrome.tabs.query({ groupId: g.id })).map((t) => t.id);
        if (ids.length) await chrome.tabs.ungroup(ids);
      } else await chrome.tabGroups.update(g.id, { collapsed: action === 'collapse' }).catch((e) => console.warn('탭 그룹:', e.message));
    }
    const verb = { collapse: '접었어요', expand: '펼쳤어요', ungroup: '풀었어요' }[action];
    const names = groups.map((g) => g.title || '(이름 없음)').join(', ');
    return { message: `탭 그룹 ${groups.length}개를 ${verb}.\n${names}`, speech: `탭 그룹 ${groups.length}개를 ${verb}.` };
  }
  if (!query) return fail('묶을 탭의 이름을 함께 말해 주세요. 예: 유튜브 탭들 그룹으로 묶어줘');
  const tabs = (await tabsNamed(query)).filter((t) => !t.pinned);
  signal.throwIfAborted();
  if (!tabs.length) return { message: `'${query}' 탭을 찾지 못했어요. 고정한 탭은 묶지 않아요.` };
  const windowId = tabs[0].windowId;
  const away = tabs.filter((t) => t.windowId !== windowId).map((t) => t.id);
  if (away.length) await chrome.tabs.move(away, { windowId, index: -1 }); // 그룹은 한 창 안에서만 만들 수 있다
  const tabIds = tabs.map((t) => t.id);
  const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
  const name = (picked(text, args?.name) || query).slice(0, 30);
  const used = new Set((await chrome.tabGroups.query({ windowId })).filter((g) => g.id !== groupId).map((g) => g.color));
  await chrome.tabGroups.update(groupId, { title: name, color: COLORS.find((c) => !used.has(c)) ?? 'blue' });
  const heading = `'${name}' 그룹으로 탭 ${tabs.length}개를 묶었어요.`;
  return {
    message: [heading, ...tabs.slice(0, 10).map((t) => `- ${t.title || t.url}`)].join('\n'),
    speech: heading,
    keepOpen: true,
    action: { actionLabel: '그룹 풀기', doneLabel: '풀었어요', onClick: () => chrome.tabs.ungroup(tabIds).catch(() => {}) },
  };
}

// ── AI 남은 한도 ── AI 0회. 호출 수는 F11 바이탈 기록, 한도는 설정(한도를 넘기면 오류에 적힌 값으로 채워진다).
function resetLabel(now = new Date()) {
  const [h, m, s] = now.toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour12: false }).split(':').map(Number);
  const at = new Date(now.getTime() + ((24 * 3600 - ((h % 24) * 3600 + m * 60 + s)) * 1000));
  return at.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });
}

export async function quota() {
  const now = new Date();
  const [{ calls, gemini }, settings] = await Promise.all([get('vitals'), get('settings')]);
  const { count } = callStats(calls, now);
  const limit = Number(settings.callLimit) || 0;
  const spent = isSpent(gemini, now) || (limit > 0 && count >= limit);
  const lines = [
    `오늘 AI를 ${count}번 불렀어요.`,
    spent
      ? `무료 한도${limit ? ` ${limit}번` : ''}을 다 썼어요.`
      : limit
        ? `무료 한도 ${limit}번 중 ${limit - count}번 남았어요.`
        : '하루 무료 한도는 아직 몰라요. 설정에서 넣거나, 한도를 넘기면 오류에 적힌 값으로 채워져요.',
    `${resetLabel(now)}(한국 시각)에 초기화돼요.`,
  ];
  return { message: lines.join('\n') };
}
