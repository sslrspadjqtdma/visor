// F27 새 메일 알림 (서비스 워커): Gmail 탭(content/gmail-watch.js)이 알려 온 새 메일을 카드·크롬 알림·음성으로 알린다.
// 메일 내용은 저장하지 않고 Gemini·텔레그램·백업으로 보내지 않는다. 안 읽은 수만 크롬을 끌 때까지 남긴다(storage.session).
import { get, onChange } from './storage.js';
import { speak } from './reminder-alarm.js';

const GMAIL = 'https://mail.google.com/mail/';
const KEY = 'mail'; // { 계정 번호: { tabId, unread } }
const PREFIX = 'mail:';

const isGmail = (url) => url?.startsWith(GMAIL) ?? false;
const isFrom = (sender) => sender.frameId === 0 && isGmail(sender.url);
const clean = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// ── Gmail 탭 ──

const load = async () => (await chrome.storage.session.get(KEY))[KEY] ?? {};

function change(edit) {
  return navigator.locks.request('visor:mail', async () => {
    const all = await load();
    const result = await edit(all);
    await chrome.storage.session.set({ [KEY]: all });
    return result;
  });
}

// 같은 계정의 Gmail 탭이 여러 개면 먼저 알려 온 탭만 쓴다.
function claim(account, tabId) {
  return change(async (all) => {
    const owner = all[account]?.tabId;
    if (owner === tabId) return true;
    const tab = owner === undefined ? null : await chrome.tabs.get(owner).catch(() => null);
    if (isGmail(tab?.url)) return false;
    all[account] = { tabId, unread: 0 };
    return true;
  });
}

// Gmail 탭을 닫거나 다른 사이트로 옮기면 안 읽은 수를 지운다.
async function forget(tabId) {
  if (!Object.values(await load()).some((m) => m.tabId === tabId)) return;
  await change((all) => {
    for (const account of Object.keys(all)) if (all[account].tabId === tabId) delete all[account];
  });
}

async function openMail(account) {
  const { tabId } = (await load())[account] ?? {};
  try {
    if (!isGmail((await chrome.tabs.get(tabId)).url)) throw new Error('Gmail 탭이 아님');
    const { windowId } = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(windowId, { focused: true });
  } catch {
    await chrome.tabs.create({ url: `${GMAIL}u/${account}/` }); // 그사이 Gmail 탭을 닫았거나 다른 사이트로 옮겼다
  }
}

// ── 알리기 ──

// 방해 금지 시간인지. 22:00~07:00처럼 자정을 넘길 수 있다.
export function isQuiet({ quietFrom, quietTo }, time) {
  if (!quietFrom || !quietTo || quietFrom === quietTo) return false;
  return quietFrom < quietTo ? time >= quietFrom && time < quietTo : time >= quietFrom || time < quietTo;
}

// 보고 있는 웹페이지에 카드를 띄운다. 넣을 수 없는 페이지면 오류를 던진다.
async function showOnTab(tabId, mail) {
  const target = { tabId, frameIds: [0] };
  const inject = (details) => chrome.scripting.executeScript({ target, injectImmediately: true, ...details });
  const [{ result: ready }] = await inject({ func: () => Boolean(globalThis.VisorPopup) });
  if (!ready) throw new Error('VISOR가 없는 탭');
  const css = await (await fetch(chrome.runtime.getURL('content/popup.css'))).text();
  await inject({ files: ['content/mail-card.js'] });
  await inject({ func: (text, data) => globalThis.VisorMailCard.show(text, data), args: [css, mail] });
}

function notify({ account, count, items, time }) {
  const one = count === 1 && items[0];
  return chrome.notifications.create(PREFIX + account, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('assets/icons/visor-128.png'),
    title: one ? one.from : `새 메일 ${count}통`,
    message: one ? one.subject : `INCOMING MAIL · ${time}`,
  });
}

async function isVisorTab(tabId) {
  const tabs = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [chrome.runtime.getURL('newtab.html')] });
  return tabs.some((t) => t.tabId === tabId);
}

async function alertMail(mail, settings) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (isGmail(tab?.url)) return; // 이미 Gmail을 보고 있다
  chrome.runtime.sendMessage({ type: 'mail-card', mail }).catch(() => {}); // 새 탭과 사이드 패널. 없으면 받는 곳이 없다
  if (!tab) await notify(mail);
  else if (!(await isVisorTab(tab.id))) await showOnTab(tab.id, mail).catch(() => notify(mail));

  if (!settings.mail.speak) return;
  const { count, items } = mail;
  const plain = count > 1 ? `새 메일 ${count}통이 왔어요.` : '새 메일이 왔어요.';
  // 보낸 사람이 밖으로 나가지 않게 PC에 설치된 목소리로만 읽는다.
  await speak(count === 1 && items.length ? `${items[0].from}님의 메일이 왔어요.` : plain, settings.voiceName, { localOnly: true, plain });
}

// ── 메시지 ──

export const MAIL_HANDLERS = {
  mailOn: async (message, sender) => isFrom(sender) && (await get('settings')).mail.enabled,

  async mailCount({ account, unread }, sender) {
    if (!isFrom(sender) || !Number.isInteger(unread) || !(await get('settings')).mail.enabled) return;
    if (await claim(account, sender.tab.id)) await change((all) => void (all[account].unread = unread));
  },

  async newMail({ account, count, items }, sender) {
    if (!isFrom(sender) || !Number.isInteger(count) || count < 1) return;
    const settings = await get('settings');
    if (!settings.mail.enabled || !(await claim(account, sender.tab.id))) return;
    const time = new Date().toTimeString().slice(0, 5);
    if (isQuiet(settings.mail, time)) return;
    const list = (Array.isArray(items) ? items : []).map((i) => ({ from: clean(i?.from, 60), subject: clean(i?.subject, 120) }));
    await alertMail({ account, count, items: list.filter((i) => i.from && i.subject), time }, settings);
  },

  openMail: ({ account }) => /^\d+$/.test(account) && openMail(account),
};

export function initMailAlert() {
  chrome.notifications.onClicked.addListener((id) => {
    if (!id.startsWith(PREFIX)) return;
    chrome.notifications.clear(id);
    openMail(id.slice(PREFIX.length));
  });
  chrome.tabs.onRemoved.addListener(forget);
  chrome.tabs.onUpdated.addListener((tabId, { url }) => url && !isGmail(url) && forget(tabId));
  // 설정에서 켜고 끄면 열려 있는 Gmail 탭에 알린다.
  onChange('settings', async ({ mail }, before) => {
    if (mail.enabled === before.mail.enabled) return;
    if (!mail.enabled) await chrome.storage.session.remove(KEY);
    for (const { id } of await chrome.tabs.query({ url: `${GMAIL}*` })) {
      chrome.tabs.sendMessage(id, { type: 'mail-on', on: mail.enabled }, { frameId: 0 }).catch(() => {});
    }
  });
}
