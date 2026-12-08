// RSS·Atom 읽기. 저작권을 지키려고 제목·링크·시간만 꺼내고 본문·이미지는 버린다.
// 서비스 워커에는 DOMParser가 없어 글자로 찾는다.
import { normalizeUrl } from './utils.js';

const TIMEOUT_MS = 10000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ITEMS = 20;
const MAX_TITLE = 200;

// kind는 GeminiError와 같은 뜻이다. 'key'면 설정 화면으로 안내한다.
export class FeedError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

// ── 쓰지 않는 출처 ──

const AI_BANNED = '이용 조건에 AI 활용 금지가 있는 출처라 쓸 수 없어요.';

// 2026-12-08에 RSS나 홈페이지에서 AI 학습·활용 금지를 확인한 곳
const AI_BANNED_SITES = ['yna.co.kr', 'hani.co.kr', 'sbs.co.kr', 'nocutnews.co.kr', 'hankyung.com'];

// 쓸 수 없는 주소면 그 이유, 괜찮으면 ''
export function refuseReason(url) {
  const { hostname } = new URL(url);
  if (/^(?:www\.|m\.)?korea\.kr$/.test(hostname)) return '정책브리핑은 RSS를 중단했어요. 부처 홈페이지의 RSS를 넣어 주세요.';
  return AI_BANNED_SITES.some((site) => hostname === site || hostname.endsWith(`.${site}`)) ? AI_BANNED : '';
}

function refuse(reason) {
  const error = new FeedError('other', reason);
  error.refused = true;
  return error;
}

// RSS의 저작권 표시에 'AI 학습 및 활용 금지' 같은 말이 있는지
const bansAi = (channel) =>
  ['copyright', 'rights', 'dc:rights', 'description'].some((tag) =>
    /(?<![a-z])(?:AI|인공지능)[^.<>]{0,30}(?:금지|금합|금함|불허)/i.test(inner(channel, tag)),
  );

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—',
};

function unescape(text) {
  return text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, dec, name) => {
    if (name) return NAMED[name] ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const inner = (xml, tag) => xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))?.[1].trim() ?? '';

// 제목에는 HTML이 한 번 더 감싸여 오기도 한다.
const readTitle = (xml) =>
  unescape(unescape(inner(xml, 'title')))
    .replace(/<\/?(?:b|i|em|strong|span|font|a|br|sub|sup)\b[^>]*>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE);

function readLink(xml, base) {
  const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] ?? '';
  const atom = [...xml.matchAll(/<link\s[^>]*>/gi)].map(([tag]) => ({ rel: attr(tag, 'rel') || 'alternate', href: attr(tag, 'href') }));
  const guid = /<guid[^>]*isPermaLink\s*=\s*["']false/i.test(xml) ? '' : inner(xml, 'guid');
  const link = unescape(inner(xml, 'link') || atom.find((l) => l.rel === 'alternate' && l.href)?.href || guid).trim();
  try {
    return link ? normalizeUrl(new URL(link, base).href) : null; // http(s)만 통과한다
  } catch {
    return null;
  }
}

// 날짜를 못 읽으면 0
function readTime(xml) {
  const text = ['published', 'pubDate', 'dc:date', 'updated'].map((tag) => inner(xml, tag)).find(Boolean) ?? '';
  return Date.parse(unescape(text).replace(/\bKST\b/, '+0900')) || 0;
}

// 글에서 쓰지 않을 부분. 이 안의 제목과 헷갈리지 않게 먼저 지운다.
const SKIP = 'description|summary|content|content:encoded|source|media:group';
const strip = (xml) =>
  xml
    .replace(new RegExp(`<(?:${SKIP})(?:\\s[^>]*)?/>`, 'gi'), '')
    .replace(new RegExp(`<(${SKIP})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>`, 'gi'), '');

// → { title, items: [{ title, url, at }], aiBanned }. RSS가 아니면 null.
export function parseFeed(text, base) {
  const xml = text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, data) => escape(data))
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  if (!/^(?:<\?[\s\S]*?\?>\s*|<!DOCTYPE[^>]*>\s*)*<(?:rss|feed|rdf:RDF)[\s>]/i.test(xml)) return null;

  const blocks = [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)];
  const items = blocks
    .slice(0, 200)
    .map(([, , block]) => strip(block))
    .map((block) => ({ title: readTitle(block), url: readLink(block, base), at: readTime(block) }))
    .filter((item) => item.title && item.url)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_ITEMS);
  const channel = blocks.reduceRight((rest, b) => rest.slice(0, b.index) + rest.slice(b.index + b[0].length), xml);
  return { title: readTitle(channel), items, aiBanned: bansAi(channel) };
}

// 국내 사이트에는 EUC-KR이 남아 있다.
function decode(buffer, contentType) {
  const head = new TextDecoder('latin1').decode(buffer.slice(0, 200));
  const charset = head.match(/<\?xml[^>]*encoding=["']([\w-]+)/i)?.[1] ?? contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer);
  }
}

// 로그인 정보(쿠키)는 보내지 않는다.
export async function fetchFeed(url, signal) {
  const reason = refuseReason(url);
  if (reason) throw refuse(reason);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let feed;
  let finalUrl = url;
  try {
    const res = await fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) throw new FeedError('retry', `주소를 열지 못했어요(${res.status}). 주소를 확인하세요.`);
    finalUrl = res.url || url;
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_BYTES) throw new FeedError('other', 'RSS가 너무 커서 읽지 못했어요.');
    feed = parseFeed(decode(buffer, res.headers.get('content-type') ?? ''), finalUrl);
  } catch (e) {
    if (e instanceof FeedError || signal?.aborted) throw e;
    throw new FeedError('retry', '주소에 연결하지 못했어요. 주소와 인터넷 연결을 확인하세요.');
  }
  if (!feed) throw new FeedError('other', 'RSS가 아니에요. 홈페이지 주소가 아니라 RSS 주소를 넣어 주세요.');
  if (feed.aiBanned) throw refuse(AI_BANNED);
  const moved = refuseReason(finalUrl); // 다른 주소로 옮겨 갔을 때
  if (moved) throw refuse(moved);
  return feed;
}
