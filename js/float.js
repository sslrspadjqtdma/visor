// F19 떠 있는 VISOR 창 (서비스 워커): Alt+V나 툴바 아이콘을 누르면 보고 있는 페이지에 창을 띄우고 닫는다.
// 창이 열린 탭을 기억해, 페이지를 옮기면 새 페이지에 다시 띄운다.
// 창을 넣을 수 없는 페이지(chrome://, 웹스토어, PDF)에서는 사이드 패널을 연다. 창의 모양과 움직임은 content/float.js에 있다.
import { get, update } from './storage.js';
import { stopVoiceIn } from './speech.js';

const BACK_MS = 15000; // 페이지를 옮긴 뒤에는 무거운 페이지를 여는 중일 수 있어 더 기다린다
const HELLO_MS = 4000; // 이 안에 창 안의 화면이 켜지지 않으면 막힌 것으로 본다
const MAX_TEXT = 15000;

// 그 탭의 창에 마지막으로 보여 준 SUMMARY 결과 (storage.session)
export const summaryKey = (tabId) => `floatSummary:${tabId}`;

const isOwnPage = (sender) => Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));

// 창을 넣을 수 있는 주소인지. 사이드 패널은 누른 순간에만 열 수 있어서 기다리지 않고 판단한다.
export function canFloat(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'file:'].includes(url.protocol)) return false;
  if (url.hostname === 'chromewebstore.google.com' || (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))) return false;
  return !/\.pdf$/i.test(url.pathname);
}

// ── 창과의 연결 ── 웹페이지도 sidepanel.html을 iframe으로 넣을 수 있다. 우리가 띄운 창만 켜지게 한 번 쓰는 표를 준다.

const waiting = new Map(); // 표 → { tabId, done }
const floats = new Map(); // 탭 번호 → 그 탭에 뜬 창과의 연결

export const floatIn = (tab) => floats.get(tab?.id);

export function connectFloat(port) {
  const tabId = port.sender.tab?.id;
  if (tabId === undefined) return;
  floats.set(tabId, port);
  port.onDisconnect.addListener(() => floats.get(tabId) === port && floats.delete(tabId));
}

const inPage = (tabId, details) => chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, injectImmediately: true, ...details });

const closeIn = (tabId) => inPage(tabId, { func: () => globalThis.VisorFloat?.close() });

const removeIn = (tabId) => inPage(tabId, { func: () => globalThis.VisorFloat?.remove() });

// 표를 만들고, 창 안의 화면이 켜지면(또는 기다릴 필요가 없어지면) true, 시간이 지나면 false를 준다.
function issue(tabId, ms, back) {
  settle(tabId);
  const token = crypto.randomUUID();
  const hello = new Promise((done) => {
    waiting.set(token, { tabId, back, done });
    setTimeout(done, ms, false);
  }).finally(() => waiting.delete(token));
  return { token, hello };
}

// 그 탭의 창을 닫았거나 새로 띄우니 앞의 창은 더 기다리지 않는다.
function settle(tabId) {
  for (const ticket of waiting.values()) if (ticket.tabId === tabId) ticket.done(true);
}

// ── 창이 열린 탭 ── 크롬을 끄면 지워진다(storage.session).

const OPEN = 'floatTabs'; // [탭 번호]

const isMarked = async (tabId) => ((await chrome.storage.session.get(OPEN))[OPEN] ?? []).includes(tabId);

const mark = (tabId, on) =>
  navigator.locks.request('visor:floatTabs', async () => {
    const tabs = (await chrome.storage.session.get(OPEN))[OPEN] ?? [];
    if (tabs.includes(tabId) === on) return;
    await chrome.storage.session.set({ [OPEN]: on ? [...tabs, tabId] : tabs.filter((id) => id !== tabId) });
  });

const isBox = (b) => ['left', 'top', 'width', 'height'].every((name) => Number.isFinite(b?.[name]) && Math.abs(b[name]) < 20000);

export const FLOAT_HANDLERS = {
  // 창 안의 화면이 켜져도 되는지 묻는다.
  async floatHello({ token }, sender) {
    const ticket = waiting.get(token);
    if (!ticket || !isOwnPage(sender) || sender.tab?.id !== ticket.tabId) throw new Error('VISOR가 띄운 창이 아니에요.');
    ticket.done(true);
    return { back: ticket.back };
  },
  // 사용자가 창을 닫았다. 창에서 읽던 소리도 멈춘다.
  async floatClosed(message, { tab }) {
    if (!tab) return;
    settle(tab.id);
    await mark(tab.id, false);
    await stopVoiceIn(tab.id);
  },
  async floatClose(message, sender) {
    if (isOwnPage(sender) && sender.tab) await closeIn(sender.tab.id);
  },
  async floatBox({ box }) {
    if (!isBox(box)) return;
    const { left, top, width, height } = box;
    await update('floatBox', () => ({ left, top, width, height }));
  },
  // 창 안 제목 줄의 버튼이 차지하는 오른쪽 너비(px). 손잡이가 그만큼 비켜 버튼을 누를 수 있게 한다.
  async floatGrip({ right }, sender) {
    if (!isOwnPage(sender) || !sender.tab || typeof right !== 'number') return;
    await inPage(sender.tab.id, { func: (r) => globalThis.VisorFloat?.setGrip(r), args: [right] });
  },
  // 창에 놓은 글·링크·이미지를 창 안의 화면에 넘긴다.
  floatDrop({ text, links, image, isLink, selection }, { tab }) {
    const string = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    const port = floatIn(tab);
    // 드롭 경로 확인용: 서비스 워커 콘솔에 남기고, 페이지 콘솔에도 답으로 돌려준다
    console.debug('[VISOR drop]', 'SW floatDrop', { tabId: tab?.id, textLength: string(text, MAX_TEXT).length, selectionLength: string(selection, MAX_TEXT).length, isLink, hasFrame: Boolean(port) });
    if (!port) return { forwarded: false, reason: 'no float port for tab' };
    try {
      port.postMessage({ drop: { text: string(text, MAX_TEXT), links: string(links, MAX_TEXT), image: string(image, MAX_TEXT), isLink: isLink === true, selection: string(selection, MAX_TEXT) } });
      return { forwarded: true };
    } catch (err) {
      return { forwarded: false, reason: String(err) };
    }
  },
};

// ── 열고 닫기 ──

async function optionsFor(token, back) {
  const [settings, saved, res] = await Promise.all([get('settings'), get('floatBox'), fetch(chrome.runtime.getURL('content/float.css'))]);
  return { src: `${chrome.runtime.getURL('sidepanel.html')}#${token}`, css: await res.text(), holo: settings.holo ?? '', saved, back };
}

// 창을 띄우거나 닫는다. 띄울 수 없는 페이지면 false.
async function toggleFloat(tabId) {
  try {
    await inPage(tabId, { files: ['content/float.js'] });
    const { token, hello } = issue(tabId, HELLO_MS, false);
    const options = await optionsFor(token, false);
    const [{ result }] = await inPage(tabId, { func: (o) => globalThis.VisorFloat.toggle(o), args: [options] });
    if (result === 'closed') return true;
    if (result !== 'open') return false;
    await mark(tabId, true);
    if (await hello) return true;
    await mark(tabId, false);
    await removeIn(tabId);
    return false;
  } catch (e) {
    console.warn('떠 있는 창:', e.message);
    return false;
  }
}

// 창이 열린 탭이 다른 페이지로 옮겼다. 새 페이지에 창이 없으면 다시 띄운다.
const reopen = (tabId) =>
  navigator.locks.request(`visor:float:${tabId}`, async () => {
    await inPage(tabId, { files: ['content/float.js'] });
    const [{ result: isOpen }] = await inPage(tabId, { func: () => globalThis.VisorFloat.isOpen() });
    if (isOpen || !(await isMarked(tabId))) return;
    const { token, hello } = issue(tabId, BACK_MS, true);
    const options = await optionsFor(token, true);
    await inPage(tabId, { func: (o) => globalThis.VisorFloat.isOpen() || globalThis.VisorFloat.open(o), args: [options] });
    hello.then((ok) => ok || removeIn(tabId)).catch(() => {}); // 막힌 페이지에 빈 창을 남기지 않는다
  });

const refused = new Map(); // 탭 번호 → 띄워 보니 넣을 수 없던 주소
const busy = new Set();

const openPanel = (windowId) => chrome.sidePanel.open({ windowId });

async function onFloatable(tab) {
  if (busy.has(tab.id)) return;
  busy.add(tab.id);
  const ok = await toggleFloat(tab.id);
  busy.delete(tab.id);
  const now = ok ? null : await chrome.tabs.get(tab.id).catch(() => null);
  if (!now || now.url !== tab.url) return; // 그사이 다른 페이지로 옮겼다
  refused.set(tab.id, tab.url);
  // 누른 지 오래되면 크롬이 패널을 열어 주지 않는다. 한 번 더 누르면 바로 연다.
  await openPanel(tab.windowId).catch(() =>
    chrome.notifications.create('visor-float', {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('assets/icons/visor-128.png'),
      title: '이 페이지에는 창을 띄울 수 없어요',
      message: 'Alt+V나 VISOR 아이콘을 한 번 더 누르면 사이드 패널로 열려요.',
    }),
  );
}

// panelIn(windowId): 그 창에 열린 사이드 패널과의 연결
export function initFloat(panelIn) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch((e) => console.warn('사이드 패널:', e.message));
  chrome.action.onClicked.addListener((tab) => {
    const panel = panelIn(tab.windowId);
    panel?.postMessage({ close: true });
    if (canFloat(tab.url) && refused.get(tab.id) !== tab.url) return onFloatable(tab);
    mark(tab.id, false); // 이 탭은 이제 사이드 패널로 본다
    if (!panel) openPanel(tab.windowId).catch((e) => console.warn('사이드 패널:', e.message));
  });
  chrome.tabs.onUpdated.addListener(async (tabId, { status }, tab) => {
    if (!status || !canFloat(tab.url) || !(await isMarked(tabId))) return;
    reopen(tabId).catch(() => {}); // 옮기는 중이거나 넣을 수 없는 페이지. 다 열리면 한 번 더 온다
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    refused.delete(tabId);
    mark(tabId, false);
    stopVoiceIn(tabId);
    chrome.storage.session.remove(summaryKey(tabId));
  });
}
