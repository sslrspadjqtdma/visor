// F27 새 메일 알림 (서비스 워커): Gmail 탭(content/gmail-watch.js)이 알려 온 새 메일을 카드·크롬 알림·음성으로 알린다.
// 메일 내용은 저장하지 않고 Gemini·텔레그램·백업으로 보내지 않는다. 안 읽은 수만 크롬을 끌 때까지 남긴다(storage.session).
import { get, onChange } from './storage.js';
import { activeTab, clock, isQuiet, showCard } from './hud-alert.js';
import { speak } from './reminder-alarm.js';

const GMAIL = 'https://mail.google.com/mail/';
const KEY = 'mail'; // { 계정 번호: { tabId, unread } }
const PREFIX = 'mail:';
const MAX_LINES = 3;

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

// 한 통이 아니거나 내용을 읽지 못했으면 수를 앞세운다.
async function alertMail({ account, count, items }, settings) {
  if (isGmail((await activeTab())?.url)) return; // 이미 Gmail을 보고 있다
  const title = 'INCOMING MAIL';
  const one = count === 1 && items[0];
  const heading = one ? one.from : `새 메일 ${count}통`;
  const lines = one ? [one.subject] : items.slice(0, MAX_LINES).map((i) => `${i.from} · ${i.subject}`);
  const buttons = [{ label: '열기', type: 'openMail', data: { account } }];
  await showCard(
    { title, time: clock(), heading, lines, buttons },
    { id: PREFIX + account, title: heading, message: one ? one.subject : `${title} · ${clock()}` },
  );

  if (!settings.mail.speak) return;
  const plain = count > 1 ? `새 메일 ${count}통이 왔어요.` : '새 메일이 왔어요.';
  // 보낸 사람이 밖으로 나가지 않게 PC에 설치된 목소리로만 읽는다.
  await speak(one ? `${one.from}님의 메일이 왔어요.` : plain, settings.voiceName, { localOnly: true, plain });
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
    if (isQuiet(settings.mail, clock())) return;
    const list = (Array.isArray(items) ? items : []).map((i) => ({ from: clean(i?.from, 60), subject: clean(i?.subject, 120) }));
    await alertMail({ account, count, items: list.filter((i) => i.from && i.subject) }, settings);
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
