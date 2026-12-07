// 서비스 워커: 콘텐츠 스크립트의 요청을 받아 Gemini를 호출하고 Vault에 저장한다.
import { get } from './js/storage.js';
import { runSkill } from './js/router.js';
import { GeminiError } from './js/gemini.js';
import { saveDoc } from './js/vault.js';

const MAX_TEXT = 15000;

// 콘텐츠 스크립트가 저장소(API 키 포함)를 직접 읽지 못하게 한다.
const lockStorage = () => chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
lockStorage();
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

function saveSummary({ title, url, lines, keywords }) {
  const points = lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
  return saveDoc({
    type: 'summary',
    name: title,
    title,
    summary: lines[0],
    tags: keywords,
    source: url,
    body: `## 핵심\n${points}\n\n## 키워드\n${keywords.join(', ')}\n\n## 출처\n${url}`,
  });
}

const HANDLERS = {
  prepare,
  summarize,
  saveSummary,
  openOptions: () => chrome.runtime.openOptionsPage(),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = HANDLERS[message.type];
  if (!handler) return false;
  Promise.resolve(handler(message)).then(
    (data) => reply({ ok: true, data }),
    (e) => {
      if (!e.kind) console.error(e);
      reply({ ok: false, kind: e.kind, message: e.kind ? e.message : '요청을 처리하지 못했어요.' });
    },
  );
  return true; // 답을 나중에 보낸다
});
