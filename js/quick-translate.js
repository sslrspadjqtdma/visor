// 영어 드래그 바로 번역 (서비스 워커): content/quick-translate.js가 0.4초 뒤 부른다.
// 단어(30자 이하)는 F23 단어 뜻, 문장(500자 이하)은 F23 번역 형식으로 Gemini 1회. 같은 글은 캐시에서 꺼내 AI를 부르지 않는다.
// 같은 탭·프레임에서 새 요청이 오거나 취소(text 없음)가 오면 이전 Gemini 요청을 끊는다.
import { get, update } from './storage.js';
import { translate, lookUp } from './translate.js';

const CACHE = 'quickTranslate'; // storage.session { 해시: { kind, data, at } }. 크롬을 끄면 지워지고 백업하지 않는다
const MAX_CACHE = 300;
const MAX_WORD = 30;
const MAX_SENTENCE = 500;
const jobs = new Map(); // '탭:프레임' → AbortController

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function cached(key) {
  return (await chrome.storage.session.get(CACHE))[CACHE]?.[key] ?? null;
}

async function remember(key, entry) {
  const all = (await chrome.storage.session.get(CACHE))[CACHE] ?? {};
  all[key] = entry;
  const keys = Object.keys(all);
  if (keys.length > MAX_CACHE) {
    keys.sort((a, b) => all[a].at - all[b].at);
    for (const old of keys.slice(0, keys.length - MAX_CACHE)) delete all[old];
  }
  await chrome.storage.session.set({ [CACHE]: all });
}

// aiBanReason: background.js의 AI 이용 금지 확인
export const quickHandlers = (aiBanReason) => ({
  // 카드의 [이 사이트에서 끄기]: 그 페이지의 호스트를 끈 사이트 목록에 넣는다. 설정의 'AI' 탭에서 지워 되돌린다.
  async quickOff({ url }) {
    const host = hostOf(url);
    if (!host) return;
    await update('settings', (s) => ({ ...s, quickOffSites: [...new Set([...s.quickOffSites, host])] }));
  },
  // { text, url, word } → { kind: 'word' | 'sentence', data, cached } | null(꺼짐·금지·너무 김). text가 없으면 취소만
  async quickTranslate({ text, url, word }, sender) {
    const id = `${sender.tab?.id}:${sender.frameId}`;
    jobs.get(id)?.abort();
    jobs.delete(id);
    if (typeof text !== 'string' || !text.trim()) return null;
    const kind = word ? 'word' : 'sentence';
    const clean = text.trim().replace(/\s+/g, ' ');
    if (clean.length > (word ? MAX_WORD : MAX_SENTENCE)) return null;
    const { quickTranslate, quickOffSites } = await get('settings');
    if (!quickTranslate || quickOffSites.includes(hostOf(url)) || (await aiBanReason(url))) return null;

    const key = await hash(`${kind}:${clean.toLowerCase()}`);
    const hit = await cached(key);
    if (hit) return { kind, data: hit.data, cached: true };

    const controller = new AbortController();
    jobs.set(id, controller);
    try {
      const data = word ? await lookUp({ text: clean }, controller.signal) : await translate({ text: clean }, controller.signal);
      await remember(key, { kind, data, at: Date.now() });
      return { kind, data, cached: false };
    } finally {
      if (jobs.get(id) === controller) jobs.delete(id);
    }
  },
});
