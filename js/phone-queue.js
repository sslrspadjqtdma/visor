// F46 PC 작업 대기열 (서비스 워커): Workers /sync로 받은 작업을 처리한다. 지금은 open(주소 열기)만.
// 즐겨찾기(SHORTCUTS)·trustedSites·F30 쇼핑몰 검색 주소면 바로 탭으로 열고, 아니면 HUD 카드 [열기] [무시]로 묻는다.
// Workers가 confirm=false라고 해도 이 PC의 목록으로 다시 확인한다. 처리한 작업은 다음 /sync 때 완료로 알린다.
import { get, update } from './storage.js';
import { clock, showCard } from './hud-alert.js';
import { getShops } from './shops.js';
import { isKnownSite } from './site-list.js';
import { listSessions } from './session-folder.js';

const MAX_BOOKMARKS = 200;

// F25 세션 북마크('VISOR 세션' 폴더)의 페이지들 [{ name, url }]
async function sessionBookmarks() {
  const sessions = await listSessions().catch(() => []);
  return sessions.flatMap((s) => s.tabs).filter((t) => webUrl(t.url)).map((t) => ({ name: t.title || t.url, url: t.url })).slice(0, MAX_BOOKMARKS);
}

const ASKING = 'phoneQueue'; // 묻는 중인 작업 { id: item } (storage.session: 크롬을 다시 켜면 다시 묻는다)
const KEY = 'queue:';
const fail = (message) => Object.assign(new Error(message), { kind: 'other' });
const bare = (host) => host.toLowerCase().replace(/^www\./, '');

function webUrl(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

// PC 등록 정보: Workers가 폰에 "켜지면 열게요"/"확인 후 열게요"를 고르고, 이름만 말한 사이트를 찾는 데 쓴다.
export async function pcInfo() {
  let { pcId, pcName } = await get('settings');
  if (!pcId) ({ pcId } = await update('settings', (s) => (s.pcId ? s : { ...s, pcId: `pc-${crypto.randomUUID()}` })));
  const [shortcuts, { trustedSites }] = await Promise.all([get('shortcuts'), get('settings')]);
  return {
    id: pcId,
    name: pcName,
    sites: shortcuts.filter((s) => webUrl(s.url)).map(({ name, url }) => ({ name, url })),
    trusted: trustedSites,
    bookmarks: await sessionBookmarks(), // 이름만 말한 사이트를 Workers가 찾는 데 쓴다
  };
}

async function isAllowed(href) {
  const url = webUrl(href);
  if (!url) return false;
  const host = bare(url.hostname);
  const [shortcuts, settings] = await Promise.all([get('shortcuts'), get('settings')]);
  if (shortcuts.some((s) => webUrl(s.url) && bare(new URL(s.url).hostname) === host)) return true;
  if (settings.trustedSites.some((h) => bare(h) === host)) return true;
  if (isKnownSite(href)) return true; // 내장 사이트 목록(site-list.js)
  if ((await sessionBookmarks()).some((b) => bare(new URL(b.url).hostname) === host)) return true;
  return getShops(settings).some((s) => s.on && href.startsWith(s.url.split('{q}')[0]));
}

async function openTab(url) {
  const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (win) await chrome.tabs.create({ url, windowId: win.id, active: true });
  else await chrome.windows.create({ url, focused: true });
}

const asking = async () => (await chrome.storage.session.get(ASKING))[ASKING] ?? {};
async function setAsking(id, item) {
  const all = await asking();
  if (item) all[id] = item;
  else delete all[id];
  await chrome.storage.session.set({ [ASKING]: all });
}

// 다음 /sync 때 Workers에 완료로 알린다.
const markDone = (id) => update('workersSync', (s) => ({ ...s, queueDone: [...new Set([...(s.queueDone ?? []), id])] }));

function askCard(item, url) {
  const title = item.payload.title || url.hostname;
  return {
    key: `${KEY}${item.id}`,
    title: 'PHONE OPEN',
    time: clock(),
    heading: title,
    lines: [url.href.length > 120 ? `${url.href.slice(0, 120)}…` : url.href],
    note: item.payload.guess
      ? 'AI가 이름으로 추정한 공식 주소예요. 맞으면 [열기]를 누르세요(이 사이트를 기억해 다음부터 바로 열어요).'
      : '폰에서 보낸 주소예요. 즐겨찾기·신뢰한 사이트가 아니라 확인 후 열어요.',
    buttons: [
      { label: '열기', type: 'queueOpen', data: { id: item.id } },
      { label: '무시', type: 'queueIgnore', data: { id: item.id } },
    ],
    closeAction: { type: 'queueIgnore', data: { id: item.id } },
    sticky: true,
    noClose: true,
  };
}

// /sync로 받은 작업. skip: 이미 처리해 Workers에 알리는 중인 id. → 이번에 처리한 id들(묻는 중인 것은 [열기]·[무시] 때 완료)
export async function receiveQueue(items, skip = []) {
  const waiting = await asking();
  const done = [];
  for (const item of items.filter((i) => !skip.includes(i.id) && !waiting[i.id])) {
    const url = item.type === 'open' ? webUrl(item.payload?.url) : null;
    if (!url) {
      done.push(item.id); // 열 수 없는 작업은 버린다
      continue;
    }
    try {
      if (!item.payload.confirm && (await isAllowed(url.href))) {
        await openTab(url.href);
        done.push(item.id);
      } else {
        await setAsking(item.id, item);
        const card = askCard(item, url);
        await showCard(card, { id: card.key, title: 'PHONE OPEN', message: `${card.heading}\n열어도 될까요?`, requireInteraction: true });
      }
    } catch (e) {
      console.warn('폰 작업:', e.message);
    }
  }
  return done;
}

export const QUEUE_HANDLERS = {
  async queueOpen({ id }) {
    const item = (await asking())[id];
    if (!item) throw fail('이미 처리한 작업이에요.');
    const url = webUrl(item.payload.url);
    await openTab(url.href);
    // AI가 추정한 주소를 열었으면 trustedSites에 기억한다.
    if (item.payload.guess) await update('settings', (s) => ({ ...s, trustedSites: [...new Set([...s.trustedSites, url.hostname])] }));
    await setAsking(id, null);
    await markDone(id);
  },
  async queueIgnore({ id }) {
    if (!(await asking())[id]) return;
    await setAsking(id, null);
    await markDone(id);
  },
};
