// F46 PC 작업 대기열 (서비스 워커): Workers /sync로 받은 작업을 처리한다. open(주소 열기), 탭 닫기(close·closeAnswer·restore), 폰→PC 명령(cmd, js/pc-run.js).
// 즐겨찾기(SHORTCUTS)·trustedSites·F30 쇼핑몰 검색 주소면 바로 탭으로 열고, 아니면 HUD 카드 [열기] [무시]로 묻는다.
// Workers가 confirm=false라고 해도 이 PC의 목록으로 다시 확인한다. 처리한 작업은 다음 /sync 때 완료로 알린다.
import { get, update } from './storage.js';
import { clock, showCard } from './hud-alert.js';
import { getShops } from './shops.js';
import { isKnownSite } from './site-list.js';
import { listSessions } from './session-folder.js';
import { closeChosen, restoreTabs, tabsToClose } from './tab-tidy.js';
import { frontTab, isVisorPage, listedTab, previousWebTab, runPcCommand } from './pc-run.js';
import { sendLink } from './send-phone.js';
import { sendToPhone, sendToPhoneButtons } from './telegram.js';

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

// ── 탭 닫기 ── close {target: 'active'} | {query, host}: 맨 앞 창의 지금 탭, 또는 제목·주소가 맞는 탭들.
// 지금 탭이 VISOR 새 탭이면 직전 탭을 닫을지 폰에 [닫기][취소]로 묻는다(closeAnswer로 답이 온다).
// 닫은 뒤 폰 답장에 탭 제목과 [되돌리기](restore), PC HUD에도 [되돌리기] 카드. 되돌리기는 chrome.sessions에서 다시 연다.
const CLOSE_ASK = 'closeAsk'; // { 작업 id: 닫을지 묻는 탭 id } (storage.session)
const CLOSED = 'closedJobs'; // { 작업 id: { urls, at } } 최근 20개 (storage.session: 크롬을 다시 켜면 되돌릴 수 없다)
const MAX_CLOSED = 20;
const MAX_TITLES = 10;
const isWebUrl = (url) => /^https?:/i.test(url ?? '');

const sessionGet = async (key) => (await chrome.storage.session.get(key))[key] ?? {};
const sessionSet = (key, value) => chrome.storage.session.set({ [key]: value });

// 폰 답장은 실패해도 작업은 끝낸다(텔레그램을 설정하지 않았을 수 있다).
const tellPhone = (text, buttons) => (buttons ? sendToPhoneButtons(text, buttons) : sendToPhone(text)).catch((e) => console.warn('폰 답장:', e.message));

async function finishClose(job, { tabs, why }) {
  if (!tabs.length) return tellPhone(why);
  const closed = await closeChosen(tabs);
  if (!closed.length) return tellPhone('그사이 탭이 이미 닫혔어요.');
  const all = await sessionGet(CLOSED);
  const kept = Object.entries({ ...all, [job]: { urls: closed.map((t) => t.url), at: Date.now() } }).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CLOSED);
  await sessionSet(CLOSED, Object.fromEntries(kept));
  const titles = closed.slice(0, MAX_TITLES).map((t) => `- ${t.title}`);
  const more = closed.length > MAX_TITLES ? [`외 ${closed.length - MAX_TITLES}개`] : [];
  const heading = `탭 ${closed.length}개를 닫았어요.`;
  await tellPhone([heading, ...titles, ...more].join('\n'), [{ text: '되돌리기', callback_data: `undo:${job}` }]);
  const card = {
    key: `${KEY}close:${job}`,
    title: 'PHONE CLOSE',
    time: clock(),
    heading,
    lines: [...closed.slice(0, MAX_TITLES).map((t) => t.title), ...more],
    note: '폰에서 닫으라고 한 탭이에요.',
    buttons: [{ label: '되돌리기', type: 'queueUndo', data: { job } }],
  };
  await showCard(card, { id: card.key, title: 'PHONE CLOSE', message: heading });
}

// 되돌리기: 폰 [되돌리기](restore 작업) 또는 HUD 카드. → 다시 연 수
async function undoClose(job, { tell = true } = {}) {
  const all = await sessionGet(CLOSED);
  const urls = all[job]?.urls;
  if (!urls) {
    if (tell) await tellPhone('되돌릴 탭을 찾지 못했어요. 크롬을 다시 켰거나 이미 되돌렸어요.');
    return 0;
  }
  const count = await restoreTabs(urls);
  delete all[job];
  await sessionSet(CLOSED, all);
  if (tell) await tellPhone(count ? `탭 ${count}개를 되돌렸어요.` : '최근 닫은 탭 목록에서 찾지 못했어요.');
  return count;
}

const TAB_JOBS = {
  async close(item) {
    const { target, query = '', host = '' } = item.payload ?? {};
    if (target !== 'active') return finishClose(item.id, await tabsToClose({ query, host }));
    const { win, active } = await frontTab();
    if (active && isVisorPage(active.url)) {
      const prev = await previousWebTab(win.id, active.id);
      if (!prev) return tellPhone('PC는 VISOR 새 탭을 보고 있고, 그 전에 보던 웹페이지 탭이 없어요.');
      await sessionSet(CLOSE_ASK, { ...(await sessionGet(CLOSE_ASK)), [item.id]: prev.id });
      return tellPhone(`PC는 VISOR 새 탭을 보고 있어요. 직전 탭을 닫을까요?\n${prev.title || prev.url}`, [
        { text: '닫기', callback_data: `cl:${item.id}:1` },
        { text: '취소', callback_data: `cl:${item.id}:0` },
      ]);
    }
    return finishClose(item.id, await tabsToClose({ target: 'active' }, active && isWebUrl(active.url) ? active : null));
  },
  async closeAnswer(item) {
    const { job, ok } = item.payload ?? {};
    const all = await sessionGet(CLOSE_ASK);
    const tabId = all[job];
    delete all[job];
    await sessionSet(CLOSE_ASK, all);
    if (!ok) return tellPhone('닫지 않았어요.');
    const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
    return finishClose(job, tab ? { tabs: [tab] } : { tabs: [], why: '그사이 그 탭이 닫혔어요.' });
  },
  restore: (item) => undoClose(item.payload?.job),
  // "PC 탭 목록"의 [n 닫기]([되돌리기]와 함께)·[n 폰으로](제목·링크)
  async tabAct(item) {
    const { job, n, act } = item.payload ?? {};
    const tab = await listedTab(job, n);
    if (!tab) return tellPhone(`${n}번 탭은 이미 닫혔거나 목록이 오래됐어요. "PC 탭 목록"을 다시 보내 주세요.`);
    if (act === 'close') return finishClose(item.id, { tabs: [tab] });
    if (!isWebUrl(tab.url)) return tellPhone('이 탭 주소는 폰에서 열 수 없어요.');
    return sendLink(`${tab.title || tab.url}\n${tab.url}`).catch((e) => tellPhone(e.message));
  },
  // 폰→PC 명령. 중복·오래된 탭 정리는 바로 닫고 [되돌리기]를 보낸다.
  async cmd(item) {
    const result = await runPcCommand(item);
    if (result?.close) await finishClose(item.id, result.close);
  },
};

// /sync로 받은 작업. skip: 이미 처리해 Workers에 알리는 중인 id. → 이번에 처리한 id들(묻는 중인 것은 [열기]·[무시] 때 완료)
export async function receiveQueue(items, skip = []) {
  const waiting = await asking();
  const done = [];
  for (const item of items.filter((i) => !skip.includes(i.id) && !waiting[i.id])) {
    if (TAB_JOBS[item.type]) {
      await TAB_JOBS[item.type](item).catch((e) => console.warn('폰 탭 작업:', e.message));
      done.push(item.id);
      continue;
    }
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
  // HUD 카드 [되돌리기]: 폰에서 닫으라고 한 탭을 다시 연다.
  async queueUndo({ job }) {
    if (!(await undoClose(job, { tell: false }))) throw fail('되돌릴 탭을 찾지 못했어요. 크롬을 다시 켰거나 이미 되돌렸어요.');
  },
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
