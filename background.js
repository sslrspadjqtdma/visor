// 서비스 워커: 콘텐츠 스크립트의 요청을 받아 Gemini를 호출하고, 1분마다 폰 명령을 확인한다.
import { get, onChange } from './js/storage.js';
import { runSkill } from './js/router.js';
import { GeminiError } from './js/gemini.js';
import { saveDoc } from './js/vault.js';
import { check, docText, sendToPhone } from './js/telegram.js';
import { initKeySync } from './js/key-sync.js';
import { morningBrief, runPhoneCommand } from './js/phone.js';

const MAX_TEXT = 15000;

// 콘텐츠 스크립트가 저장소(API 키 포함)를 직접 읽지 못하게 한다.
function lockStorage() {
  for (const area of [chrome.storage.local, chrome.storage.sync]) area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
}
lockStorage();
initKeySync();
chrome.runtime.onStartup.addListener(lockStorage);

// V 버튼을 띄워도 되는 사이트인지 확인하고, 버튼·팝업 스타일을 준다.
async function prepare({ hosts }) {
  const { blockedSites } = await get('settings');
  const blocked = hosts.some((host) => blockedSites.some((b) => host === b || host.endsWith(`.${b}`)));
  if (blocked) return { show: false };
  const css = await (await fetch(chrome.runtime.getURL('content/popup.css'))).text();
  return { show: true, css };
}

// 문자열만 남겨 3개를 맞춘다.
function three(value) {
  const list = Array.isArray(value) ? value : [];
  return list.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean).slice(0, 3);
}

async function summarize({ text }) {
  const data = await runSkill('summarize', text.slice(0, MAX_TEXT), { json: true });
  const lines = three(data?.lines);
  const keywords = three(data?.keywords);
  if (lines.length < 3 || keywords.length < 3) {
    throw new GeminiError('retry', '요약을 만들지 못했어요. 다시 시도하세요.');
  }
  return { lines, keywords };
}

function summaryDoc({ title, url, lines, keywords }) {
  const points = lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
  return {
    type: 'summary',
    name: title,
    title,
    summary: lines[0],
    tags: keywords,
    source: url,
    body: `## 핵심\n${points}\n\n## 키워드\n${keywords.join(', ')}\n\n## 출처\n${url}`,
  };
}

// ── 폰 연동 (F20) ──
const ALARM = 'telegram';
const checkPhone = () => check({ runCommand: runPhoneCommand, morningBrief });

// 텔레그램 토큰이 있을 때만 1분마다 깨어난다.
async function syncAlarm({ telegram }) {
  if (!telegram.token) return chrome.alarms.clear(ALARM);
  if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
}

chrome.alarms.onAlarm.addListener((alarm) => alarm.name === ALARM && checkPhone());
chrome.runtime.onStartup.addListener(() => {}); // 크롬을 켜면 깨어나 아래에서 알람을 확인한다
chrome.runtime.onInstalled.addListener(() => {});
onChange('settings', syncAlarm);
get('settings').then(syncAlarm);

// 웹페이지가 아니라 확장프로그램 화면에서 온 요청인지
const isOwnPage = (sender) => sender.url?.startsWith(chrome.runtime.getURL(''));

const HANDLERS = {
  prepare,
  summarize,
  saveSummary: (message) => saveDoc(summaryDoc(message)),
  sendSummary: (message) => sendToPhone(docText(summaryDoc(message))),
  // 콘텐츠 스크립트는 저장소를 읽지 못하므로 목소리 이름만 알려 준다.
  getVoiceName: async () => (await get('settings')).voiceName,
  openOptions: () => chrome.runtime.openOptionsPage(),
  // 설정 화면이 /start를 기다리는 동안 바로 확인한다.
  checkPhone: async (message, sender) => {
    if (isOwnPage(sender)) await checkPhone();
  },
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = HANDLERS[message.type];
  if (!handler) return false;
  Promise.resolve(handler(message, sender)).then(
    (data) => reply({ ok: true, data }),
    (e) => {
      if (!e.kind) console.error(e);
      reply({ ok: false, kind: e.kind, message: e.kind ? e.message : '요청을 처리하지 못했어요.' });
    },
  );
  return true; // 답을 나중에 보낸다
});
