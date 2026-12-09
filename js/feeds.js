// feed 스킬: 설정에 등록한 공식 RSS에서 종류별 최신 소식 5개를 모으고, 제목만 보고 정리한다.
// 화면을 쓰지 않아 새 탭(actions.js)과 서비스 워커(phone.js)가 함께 쓴다.
import { get, update } from './storage.js';
import { runSkill } from './router.js';
import { FeedError, fetchFeed, refuseReason } from './rss.js';
import { dateKey, dateParts, normalizeUrl, timeKey } from './utils.js';

const CACHE_MS = 10 * 60 * 1000;
const MAX_NEWS = 5;

export const TYPES = { youtube: '유튜브', blog: '블로그', site: '사이트' };

// ── 구독 목록 (설정) ──

const YOUTUBE_FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=';

// 유튜브는 채널 ID나 채널 주소만 적어도 RSS 주소로 바꾼다.
function toFeedUrl(input) {
  const text = input.trim();
  if (/^UC[\w-]{22}$/.test(text)) return YOUTUBE_FEED + text;
  const url = normalizeUrl(text);
  if (!url) throw new FeedError('other', 'http나 https로 시작하는 RSS 주소를 넣어 주세요.');
  const { hostname, pathname } = new URL(url);
  if (!/(^|\.)youtube\.com$/.test(hostname) || pathname.startsWith('/feeds/')) return url;
  const id = pathname.match(/^\/channel\/(UC[\w-]{22})(?:\/|$)/)?.[1];
  if (!id) throw new FeedError('other', '유튜브는 UC로 시작하는 채널 ID를 넣어 주세요. 찾는 방법은 아래 안내를 보세요.');
  return YOUTUBE_FEED + id;
}

// RSS가 맞는지 확인하고 목록에 넣는다. 이름을 비우면 RSS에 적힌 이름을 쓴다.
// 유튜브 주소면 고른 종류와 상관없이 유튜브로 넣는다.
export async function addFeed({ type, name, url: input }) {
  const url = toFeedUrl(input);
  const isYoutube = /(^|\.)youtube\.com$/.test(new URL(url).hostname);
  if (type === 'youtube' && !isYoutube) throw new FeedError('other', '유튜브 주소가 아니에요. 종류를 블로그나 사이트로 바꿔 주세요.');
  const has = (feeds) => feeds.some((f) => f.url === url);
  const duplicate = new FeedError('other', '이미 구독한 주소예요.');
  if (has((await get('settings')).feeds)) throw duplicate;
  const { title } = await fetchFeed(url);
  const feed = { name: (name.trim() || title || new URL(url).hostname).slice(0, 40), type: isYoutube ? 'youtube' : type, url };
  let added = false;
  await update('settings', (s) => {
    added = !has(s.feeds);
    return added ? { ...s, feeds: [...s.feeds, feed] } : s;
  });
  if (!added) throw duplicate;
  return feed;
}

// patch: { keywords: 제목에 있어야 할 낱말들, aiSummary: 제목을 Gemini로 보내도 되는지 }
export const updateFeed = (url, patch) =>
  update('settings', (s) => ({ ...s, feeds: s.feeds.map((f) => (f.url === url ? { ...f, ...patch } : f)) }));

export const removeFeed = (url) => update('settings', (s) => ({ ...s, feeds: s.feeds.filter((f) => f.url !== url) }));

// ── 어떤 구독을 볼지 ── AI 호출을 아끼려고 낱말로 고른다.

const WORDS = {
  youtube: /영상|유튜브|비디오|채널/,
  blog: /블로그/,
  site: /사이트|홈페이지/,
};

const flat = (text) => text.toLowerCase().replace(/\s+/g, '');

// → { feeds, label }
export function pickFeeds(text, feeds) {
  const named = feeds.filter((f) => flat(f.name).length > 1 && !WORDS_ONLY.has(flat(f.name)) && flat(text).includes(flat(f.name)));
  if (named.length) return { feeds: named, label: named.map((f) => f.name).join('·') };

  const picked = Object.keys(TYPES).filter((type) => WORDS[type].test(text));
  if (!picked.length) return { feeds, label: '구독' };
  return { feeds: feeds.filter((f) => picked.includes(f.type)), label: picked.map((type) => TYPES[type]).join('·') };
}

// 이름이 이 낱말뿐이면 종류로 본다.
const WORDS_ONLY = new Set([...Object.values(TYPES), '영상', '채널', '소식']);

// ── 소식 모으기 ──

const isFresh = (at) => Date.now() - at >= 0 && Date.now() - at < CACHE_MS;

// 10분 안에 받은 것은 다시 쓴다. → { items, failed: 못 가져온 구독 이름, refused: 이용 조건 때문에 뺀 구독 이름 }
async function loadItems(feeds, signal) {
  const cache = await get('feedCache');
  const fetched = {};
  const failed = [];
  const refused = [];
  const lists = await Promise.all(
    feeds.map(async ({ name, url, keywords, aiSummary }) => {
      let items = isFresh(cache.feeds[url]?.at) && !refuseReason(url) ? cache.feeds[url].items : null;
      if (!items) {
        try {
          items = (await fetchFeed(url, signal)).items;
          fetched[url] = { at: Date.now(), items };
        } catch (e) {
          if (signal.aborted) throw e;
          console.warn('RSS:', name, e.message);
          (e.refused ? refused : failed).push(name);
          return [];
        }
      }
      const words = Array.isArray(keywords) ? keywords.map(flat) : [];
      return items
        .filter(({ title }) => !words.length || words.some((w) => flat(title).includes(w)))
        .map((item) => ({ ...item, source: name, ai: aiSummary === true }));
    }),
  );
  if (Object.keys(fetched).length) {
    await update('feedCache', (c) => ({
      ...c,
      feeds: { ...Object.fromEntries(Object.entries(c.feeds).filter(([, f]) => isFresh(f.at))), ...fetched },
    }));
  }
  const seen = new Set();
  const items = lists
    .flat()
    .sort((a, b) => b.at - a.at)
    .filter(({ url, title }) => !seen.has(url) && !seen.has(title) && seen.add(url).add(title))
    .slice(0, MAX_NEWS);
  return { items, failed, refused };
}

// 제목만 보내 2~3줄로 정리한다. 같은 제목이면 10분 동안 다시 쓴다.
async function summarizeTitles(items, signal) {
  const text = items.map((i) => `- ${i.title}`).join('\n');
  const { note } = await get('feedCache');
  if (note?.text === text && isFresh(note.at)) return note.lines;
  const data = await runSkill('feed', text, { signal, json: true });
  const lines = (Array.isArray(data?.lines) ? data.lines : [])
    .map((l) => (typeof l === 'string' ? l.replace(/\s+/g, ' ').trim() : ''))
    .filter(Boolean)
    .slice(0, 3);
  if (!lines.length) throw new FeedError('retry', 'AI 답변을 읽지 못했어요.');
  await update('feedCache', (c) => ({ ...c, note: { text, lines, at: Date.now() } }));
  return lines;
}

// 12/8 09:10. 오늘이면 시각만
function timeLabel(at, now) {
  if (!at) return '';
  const d = new Date(at);
  const time = timeKey(d);
  return dateKey(d) === dateKey(now) ? time : `${dateParts(d).slice(1).join('/')} ${time}`;
}

// → { title, label, items: [{ title, url, meta }], lines, notes }. lines는 정리, notes는 알릴 것.
export async function tellFeed(text, signal) {
  const now = new Date();
  const [, month, day] = dateParts(now);
  const { feeds: all } = await get('settings');
  if (!all.length) throw new FeedError('key', '설정에서 RSS를 구독하면 새 소식을 알려 드려요.');
  const { feeds, label } = pickFeeds(text, all);
  if (!feeds.length) throw new FeedError('key', `'${label}' 종류로 구독한 RSS가 없어요. 설정에서 추가하세요.`);

  const { items, failed, refused } = await loadItems(feeds, signal);
  if (!items.length && failed.length) throw new FeedError('retry', `RSS를 가져오지 못했어요: ${failed.join(', ')}`);
  const refusedNote = `이용 조건(AI 활용 금지)이나 RSS 중단 때문에 뺀 곳: ${refused.join(', ')}. 설정에서 지워 주세요.`;
  if (!items.length && refused.length) throw new FeedError('key', refusedNote);
  const notes = failed.length ? [`가져오지 못한 곳: ${failed.join(', ')}`] : [];
  if (refused.length) notes.push(refusedNote);

  // 'AI 정리 허용'을 켠 출처의 제목만 Gemini로 보낸다.
  const allowed = items.filter((i) => i.ai);
  let lines = [];
  if (allowed.length) {
    try {
      lines = await summarizeTitles(allowed, signal);
    } catch (e) {
      if (signal.aborted) throw e;
      if (!e.kind) console.error(e);
      notes.push(`AI 정리는 만들지 못했어요. ${e.kind ? e.message : ''}`.trim()); // 목록은 그대로 보여 준다
    }
  }
  signal.throwIfAborted();
  return {
    label,
    title: `${month}월 ${day}일 ${label} 소식`,
    items: items.map(({ title, url, source, at }) => ({ title, url, meta: [source, timeLabel(at, now)].filter(Boolean).join(' · ') })),
    lines,
    notes,
  };
}

// 저장 버튼을 눌렀을 때 Vault에 남길 문서. 제목·링크·정리만 담는다.
export function feedDoc({ label, title, items, lines }) {
  const list = items.map((i, n) => `${n + 1}. ${i.title}\n   ${i.url}`).join('\n');
  return {
    type: 'feed',
    name: label,
    title,
    summary: lines[0] ?? items[0].title,
    body: `${lines.length ? `## 정리\n${lines.join('\n')}\n\n` : ''}## 목록\n${list}`,
  };
}

export function feedReply({ title, items, lines, notes }) {
  if (!items.length) return [`${title}이 없어요.`, ...notes].join('\n');
  const list = items.map((i, n) => `${n + 1}. ${i.title}\n${i.meta}\n${i.url}`).join('\n\n');
  return [title, lines.join('\n'), list, notes.join('\n')].filter(Boolean).join('\n\n');
}
