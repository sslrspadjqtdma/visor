// F37 탭 찾기·정리: 모든 창의 탭에서 찾아 그 탭으로 가거나, 같은 주소 탭·오래 안 본 탭을 골라 닫는다.
// Gemini는 라우터 1번만 쓴다. 정리(dedupe·idle)는 고정한 탭·소리 나는 탭·지금 탭을 닫지 않는다.
// F46 닫기(close): "지금 보고 있는/이 탭 닫아줘"는 지금 탭(고정·소리 나는 탭이면 닫지 않음), "○○ 탭 닫아줘"는 제목·주소가 맞는 탭 모두(이름을 말했으니 고정·소리 나는 탭도).
// readClose는 크롬 API를 쓰지 않아 Workers(텔레그램 → PC 대기열)도 같이 쓴다.
import { siteHost } from './site-list.js';

const ACTIONS = ['find', 'dedupe', 'idle', 'close'];
const REOPEN_RE = /다시|되살|복원|살려|되돌/; // '방금 닫은 탭 다시 열어줘'는 닫기가 아니다(reopen)
const TIDY_RE = /중복|같은\s*(?:주소|탭|페이지)|겹치는|안\s*(?:본|쓴|쓰는|보는)|오래|방치|묵은/;
const ACTIVE_RE = /(?:^|\s)(?:지금|현재|이)\s*(?:보고\s*있는|보는|열린|켜진|열려\s*있는)?\s*(?:탭|페이지|창)|보고\s*있는\s*(?:탭|페이지)/;

// "이 탭 닫아줘" → { target: 'active' }, "유튜브 탭 닫아줘" → { query: '유튜브', host: 'youtube.com' }. 닫으라는 말이 아니면 null
export function readClose(text) {
  if (!/닫/.test(text ?? '') || !/탭|페이지/.test(text) || TIDY_RE.test(text) || REOPEN_RE.test(text)) return null;
  if (ACTIVE_RE.test(text)) return { target: 'active' };
  const query = text.replace(/\s*(?:탭|페이지)\s*(?:을|를|들|들을|은|는)?\s*(?:다|모두|전부|좀)?\s*닫[\s\S]*$/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
  if (!query) return null;
  return { query, host: siteHost(query) };
}

// ── 좌우 나란히(split) ── "유튜브랑 쿠팡 나란히 나눠", "왼쪽에 지메일 오른쪽에 노션" → { left, right }(문장에 있는 말만, 지금·직전 탭이면 ''). 아니면 null
// 이름은 사이트 목록(js/site-list.js) 이름·별칭이면 그 호스트로, 아니면 열린 탭 제목·주소로 찾는다(findTabs). AI가 이름을 짓지 않는다.
const SPLIT_RE = /왼쪽[\s\S]*오른쪽|나란히|좌우로|양옆|반반|반\s*화면|화면\s*(?:을\s*)?(?:반으로|둘로)|화면\s*분할|분할|반으로\s*나눠/;
const HERE_RE = /^(?:이|지금|현재|직전|이전|방금|아까)\s*(?:보는|본|보던|열린)?\s*(?:탭|창|페이지|거|것)?$/;
const tabName = (v) => {
  const name = String(v ?? '').replace(/\s*(?:탭|창|페이지)\s*$/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
  return HERE_RE.test(name) || HERE_RE.test(`${name} 탭`) ? '' : name;
};
export function readSplit(text) {
  const t = String(text ?? '').trim();
  if (!SPLIT_RE.test(t) || /그룹|묶/.test(t)) return null;
  const sides = /왼쪽\s*(?:에|엔|은|는)?\s*(.+?)\s*(?:을|를|,)?\s*오른쪽\s*(?:에|엔|은|는)?\s*(.+?)\s*(?:을|를)?\s*(?:띄워|놔|놓아|두|열어|나란히|$)/.exec(t);
  if (sides) return { left: tabName(sides[1]), right: tabName(sides[2]) };
  const pair = /^(.+?)\s*(?:이랑|랑|하고|와|과|,)\s*(.+?)\s*(?:탭|창)?\s*(?:을|를|들을|들)?\s*(?:좌우|나란히|양옆|반반|반\s*화면|화면|분할|반으로)/.exec(t);
  if (pair) return { left: tabName(pair[1]), right: tabName(pair[2]) };
  return { left: '', right: '' }; // 이름 없이 "나란히 놔줘": 지금 탭과 직전 탭
}
const DEFAULT_MINUTES = 60;
const MAX_MINUTES = 30 * 24 * 60;
const MAX_QUERY = 60;

const isWeb = (url) => /^(https?|file):/i.test(url ?? '');
const flat = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, '');

// "2시간" → 120. 없으면 0
function readMinutes(text) {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(분|시간|일)/);
  if (!m) return 0;
  return Math.round(Number(m[1]) * { 분: 1, 시간: 60, 일: 1440 }[m[2]]);
}

// 라우터가 채운 args. 비었으면 문장에서 읽는다. → { action, query, minutes }. 라우터 query는 문장에 그대로 있을 때만 쓴다(AI가 지은 이름 막기).
const said = (text, value) => typeof value === 'string' && value.trim() && flat(text).includes(flat(value));
export function readTabArgs(text, args = {}) {
  const action = ACTIONS.includes(args.action) ? args.action : /중복|같은\s*(?:주소|탭|페이지)|겹치는/.test(text) ? 'dedupe' : /안\s*(?:본|쓴|쓰는|보는)|오래|방치|묵은/.test(text) ? 'idle' : readClose(text) ? 'close' : 'find';
  const picked = said(text, args.query) ? args.query.trim().slice(0, MAX_QUERY) : '';
  const query = picked || text.replace(/\s*(?:탭|창)?\s*(?:을|를)?\s*(?:찾아|어디|열려\s*있는|켜진)[\s\S]*$/, '').trim().slice(0, MAX_QUERY);
  const asked = Number(args.minutes);
  const minutes = Math.min(MAX_MINUTES, Math.max(1, Number.isFinite(asked) && asked > 0 ? Math.round(asked) : readMinutes(text) || DEFAULT_MINUTES));
  return { action, query, minutes };
}

const allTabs = async () => (await chrome.tabs.query({})).filter((t) => isWeb(t.url));

// 이름으로 탭 찾기: 사이트 목록 이름·별칭이면(유튜브 → youtube.com) 그 호스트의 탭, 없으면 제목·주소에 그 말이 든 탭. 최근에 본 탭이 먼저
export async function findTabs(query) {
  const q = flat(query);
  if (!q) return [];
  const tabs = await allTabs();
  const host = siteHost(query);
  const byHost = host ? tabs.filter((t) => hostOf(t.url) === host) : [];
  const found = byHost.length ? byHost : tabs.filter((t) => flat(t.title).includes(q) || flat(t.url).includes(q));
  return found.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
}

export async function goToTab({ id, windowId }) {
  await chrome.tabs.update(id, { active: true });
  await chrome.windows.update(windowId, { focused: true });
}

const keep = (t, current) => t.pinned || t.audible || t.id === current?.id;
const sameUrl = (url) => url.replace(/#.*$/, '');

// 같은 주소 탭 중 하나만 남긴다. 남길 탭: 닫지 않는 탭(고정·소리·지금 탭) → 최근에 본 탭. → 닫을 탭들
export async function duplicateTabs(current) {
  const groups = new Map();
  for (const t of await allTabs()) groups.set(sameUrl(t.url), [...(groups.get(sameUrl(t.url)) ?? []), t]);
  return [...groups.values()].flatMap((tabs) => {
    if (tabs.length < 2) return [];
    const [kept] = [...tabs].sort((a, b) => keep(b, current) - keep(a, current) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    return tabs.filter((t) => t !== kept && !keep(t, current));
  });
}

// minutes분 넘게 보지 않은 탭. 오래된 것이 먼저
export async function idleTabs(minutes, current) {
  const before = Date.now() - minutes * 60 * 1000;
  return (await allTabs()).filter((t) => !t.active && !keep(t, current) && t.lastAccessed && t.lastAccessed < before).sort((a, b) => a.lastAccessed - b.lastAccessed);
}

// 닫고, 되돌릴 때 쓸 주소 목록을 돌려준다. 그사이 닫힌 탭은 건너뛴다.
export async function closeTabs(tabs, current) {
  const open = new Set((await chrome.tabs.query({})).map((t) => t.id));
  const closing = tabs.filter((t) => open.has(t.id) && t.id !== current?.id);
  if (closing.length) await chrome.tabs.remove(closing.map((t) => t.id));
  return closing.map((t) => t.url);
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// F46 닫을 탭 고르기 → { tabs, why: 닫지 않은 까닭 }. current: 지금 탭(없으면 null)
export async function tabsToClose({ target, query = '', host = '' }, current) {
  if (target === 'active') {
    if (!current) return { tabs: [], why: '지금 보는 웹페이지 탭을 찾지 못했어요.' };
    if (current.pinned || current.audible) {
      return { tabs: [], why: `${current.pinned ? '고정한' : '소리 나는'} 탭이라 닫지 않았어요. 탭 이름으로 말하면 닫아요. (예: 유튜브 탭 닫아줘)` };
    }
    return { tabs: [current] };
  }
  const q = flat(query);
  if (!q) return { tabs: [], why: '닫을 탭의 이름을 함께 말해 주세요. 예: 유튜브 탭 닫아줘' };
  const all = await allTabs();
  const byHost = host ? all.filter((t) => hostOf(t.url) === host) : []; // 사이트 목록 이름이면 그 호스트, 없으면 제목·주소
  const tabs = byHost.length ? byHost : all.filter((t) => flat(t.title).includes(q) || flat(t.url).includes(q));
  return { tabs, why: tabs.length ? '' : `'${query}' 탭을 찾지 못했어요.` };
}

// 고른 탭을 닫고 [{ title, url }]를 돌려준다(되돌리기는 restoreTabs에 주소를 준다). 그사이 닫힌 탭은 건너뛴다.
export async function closeChosen(tabs) {
  const open = new Set((await chrome.tabs.query({})).map((t) => t.id));
  const closing = tabs.filter((t) => open.has(t.id));
  if (closing.length) await chrome.tabs.remove(closing.map((t) => t.id));
  return closing.map((t) => ({ title: t.title || t.url, url: t.url }));
}

// 방금 닫은 탭을 최근 닫은 목록(sessions)에서 찾아 다시 연다. → 다시 연 수
export async function restoreTabs(urls) {
  const left = [...urls];
  const found = [];
  for (const { tab } of await chrome.sessions.getRecentlyClosed()) {
    const i = tab ? left.indexOf(tab.url) : -1;
    if (i < 0) continue;
    left.splice(i, 1);
    found.push(tab.sessionId);
  }
  let count = 0;
  for (const id of found.reverse()) {
    try {
      await chrome.sessions.restore(id);
      count++;
    } catch (e) {
      console.warn('탭 되돌리기:', e.message);
    }
  }
  return count;
}

// "3시간 전", "2일 전"
export function idleLabel(at, now = Date.now()) {
  const minutes = Math.max(1, Math.round((now - at) / 60000));
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}시간 전`;
  return `${Math.round(minutes / 1440)}일 전`;
}

export function minutesLabel(minutes) {
  if (minutes % 1440 === 0) return `${minutes / 1440}일`;
  if (minutes % 60 === 0) return `${minutes / 60}시간`;
  return `${minutes}분`;
}
