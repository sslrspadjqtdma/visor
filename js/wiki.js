// F33 위키백과 지식: 문서 요약을 받아 그 내용만으로 3줄로 답한다. 화면을 쓰지 않아 새 탭과 폰 명령이 함께 쓴다.
import { runSkill } from './router.js';
import { get, update } from './storage.js';

export const WIKI_NOTICE = '위키백과 기준 · CC BY-SA';

const CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE = 100;
const TIMEOUT_MS = 8000;
const MAX_LINES = 3;
const MAX_EXTRACT = 3000;

const clean = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 100) : '');
const flat = (text) => text.toLowerCase().replace(/[\s_·.,?!'"()]+/g, '');
const isFresh = ({ at }) => Date.now() - at >= 0 && Date.now() - at < CACHE_MS;

// 라우터가 검색어를 주지 않았을 때 문장에서 뽑는다.
function readQuery(text) {
  const bare = text.replace(/[.?!~\s]+$/, '');
  return clean(
    bare
      .replace(/\s*(?:을|를)?\s*(?:위키백과|위키)(?:에서|로|에)?\s*(?:좀\s*)?(?:찾아|검색해|알려)?\s*(?:줘|주세요)?요?$/, '')
      .replace(/(?:이|가|은|는|란|이란)?\s*(?:누구|뭐|무엇|어디|어떤 (?:사람|곳))(?:야|지|예요|에요|인가요|이야|인지|죠)?\s*(?:좀\s*)?(?:알려|설명해)?\s*(?:줘|주세요)?요?$/, ''),
  );
}

async function request(url, signal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`위키백과 ${res.status}`);
  return res.json();
}

// 검색해서 처음 나오는 문서. 동음이의어 문서는 건너뛴다. exact는 제목이 검색어와 맞는지.
async function findPage(lang, query, signal) {
  if (!query) return null;
  const host = `https://${lang}.wikipedia.org`;
  const found = await request(`${host}/w/rest.php/v1/search/page?${new URLSearchParams({ q: query, limit: 3 })}`, signal);
  const q = flat(query);
  const isExact = ({ title, matched_title: other }) =>
    [title, other].some((t) => t && flat(t) && (q.includes(flat(t)) || flat(t).includes(q)));
  const pages = (found?.pages ?? []).map((p) => ({ ...p, exact: isExact(p) })).sort((a, b) => b.exact - a.exact);
  for (const { key, exact } of pages) {
    const doc = await request(`${host}/api/rest_v1/page/summary/${encodeURIComponent(key)}`, signal);
    if (doc?.type !== 'standard' || !doc.extract) continue;
    return { title: doc.title, extract: doc.extract.slice(0, MAX_EXTRACT), url: `${host}/wiki/${encodeURIComponent(key)}`, exact };
  }
  return null;
}

// 한국어 문서를 먼저, 제목이 맞는 문서가 없으면 영어 문서를 찾는다. 연결하지 못하면 null. → { title, extract, url, exact }
// F36 스캔도 AI 없이 이것만 쓴다.
export async function pickPage(query, english, signal) {
  const search = (lang, q) =>
    findPage(lang, q, signal).catch((e) => {
      signal?.throwIfAborted();
      console.warn('위키백과:', e.message);
      return null;
    });
  const ko = await search('ko', query);
  if (ko?.exact) return ko;
  const en = await search('en', english || query);
  return en?.exact ? en : (ko ?? en);
}

// args는 라우터가 읽은 { query, english }. → { lines, title, url }, 답할 문서를 찾지 못하면 null(ask로 넘긴다).
export async function askWiki(text, signal, args) {
  const id = flat(text);
  const cache = await get('wikiCache');
  const saved = Object.hasOwn(cache, id) ? cache[id] : null;
  if (saved && isFresh(saved)) return saved;

  const page = await pickPage(clean(args?.query) || readQuery(text), clean(args?.english), signal);
  if (!page) return null;
  const context = `## 위키백과 문서\n제목: ${page.title}\n${page.extract}`;
  const data = await runSkill('wiki', text, { signal, json: true, context, temperature: 0 });
  const lines = (Array.isArray(data?.lines) ? data.lines : []).map((l) => (typeof l === 'string' ? l.trim() : '')).filter(Boolean).slice(0, MAX_LINES);
  if (data?.found !== true || !lines.length) return null;

  const entry = { at: Date.now(), lines, title: page.title, url: page.url };
  await update('wikiCache', (c) =>
    Object.fromEntries([...Object.entries(c).filter(([key, e]) => key !== id && isFresh(e)), [id, entry]].slice(-MAX_CACHE)),
  );
  return entry;
}
