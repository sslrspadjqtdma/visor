// F33·F36·F44 위키백과 문서 찾기(AI 없음). 크롬 API를 쓰지 않아 Workers(텔레그램 사진 스캔)도 같이 쓴다.
const TIMEOUT_MS = 8000;
const MAX_EXTRACT = 3000;

const flat = (text) => text.toLowerCase().replace(/[\s_·.,?!'"()]+/g, '');
// 확장프로그램에서는 쿠키를 보내지 않고, Workers에서는(credentials를 받지 않음) 위키백과가 요구하는 User-Agent를 붙인다.
const OPTIONS = globalThis.chrome?.runtime ? { credentials: 'omit' } : { headers: { 'User-Agent': 'VISOR-worker/1.0' } };

async function request(url, signal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, { ...OPTIONS, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`위키백과 ${res.status}`);
  return res.json();
}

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
