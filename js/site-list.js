// 내장 사이트 목록: 이름 → 공식 주소와 검색 주소({q} 자리에 검색어). F46 폰 "PC에 유튜브 띄워놔"에서 즐겨찾기·세션 북마크에 없을 때 쓰고,
// "유튜브에서 쫀득 검색해줘"처럼 사이트+검색어로 말하면 검색 주소를 쓴다(새 탭 AI CMD·미니 HUD·텔레그램 모두).
// 크롬 API·화면을 쓰지 않아 Workers도 같이 쓴다(sites.js가 다시 내보낸다). 이름은 여러 개, 공백·대소문자는 보지 않는다.
export const SITES = [
  [['유튜브', 'youtube', '유투브'], 'https://www.youtube.com/', 'https://www.youtube.com/results?search_query={q}'],
  [['네이버', 'naver'], 'https://www.naver.com/', 'https://search.naver.com/search.naver?query={q}'],
  [['네이버 메일', '네이버메일'], 'https://mail.naver.com/'],
  [['네이버 지도', '네이버지도', '네이버 맵'], 'https://map.naver.com/', 'https://map.naver.com/p/search/{q}'],
  [['구글 지도', '구글지도', '구글 맵', 'google maps'], 'https://www.google.com/maps/', 'https://www.google.com/maps/search/{q}'],
  [['다음', 'daum'], 'https://www.daum.net/', 'https://search.daum.net/search?q={q}'],
  [['구글', 'google'], 'https://www.google.com/', 'https://www.google.com/search?q={q}'],
  [['지메일', 'gmail', '구글 메일'], 'https://mail.google.com/'],
  [['구글 드라이브', '드라이브', 'google drive'], 'https://drive.google.com/'],
  [['쿠팡', 'coupang'], 'https://www.coupang.com/', 'https://www.coupang.com/np/search?q={q}'],
  [['G마켓', '지마켓', 'gmarket'], 'https://www.gmarket.co.kr/', 'https://www.gmarket.co.kr/n/search?keyword={q}'],
  [['11번가', '십일번가', '11st'], 'https://www.11st.co.kr/', 'https://search.11st.co.kr/Search.tmall?kwd={q}'],
  [['옥션', 'auction'], 'https://www.auction.co.kr/'],
  [['SSG', 'SSG닷컴', '쓱'], 'https://www.ssg.com/'],
  [['무신사', 'musinsa'], 'https://www.musinsa.com/', 'https://www.musinsa.com/search/goods?keyword={q}'],
  [['다나와', 'danawa'], 'https://www.danawa.com/', 'https://search.danawa.com/dsearch.php?query={q}'],
  [['당근', '당근마켓', 'daangn'], 'https://www.daangn.com/'],
  [['위키백과', '위키피디아', '위키', 'wikipedia'], 'https://ko.wikipedia.org/', 'https://ko.wikipedia.org/w/index.php?search={q}'],
  [['나무위키', 'namuwiki'], 'https://namu.wiki/', 'https://namu.wiki/Go?q={q}'],
  [['깃허브', '깃헙', 'github'], 'https://github.com/', 'https://github.com/search?q={q}'],
  [['아마존', 'amazon'], 'https://www.amazon.com/', 'https://www.amazon.com/s?k={q}'],
  [['노션', 'notion'], 'https://www.notion.so/'],
  [['넷플릭스', 'netflix'], 'https://www.netflix.com/'],
  [['인스타그램', '인스타', 'instagram'], 'https://www.instagram.com/'],
  [['페이스북', 'facebook'], 'https://www.facebook.com/'],
  [['엑스', '트위터', 'twitter', 'x'], 'https://x.com/'],
  [['챗GPT', '챗지피티', 'chatgpt'], 'https://chatgpt.com/'],
  [['클로드', 'claude'], 'https://claude.ai/'],
  [['제미나이', 'gemini'], 'https://gemini.google.com/'],
].map(([names, url, search = '']) => ({ names, url, search }));

const flat = (text) => String(text ?? '').toLowerCase().replace(/[\s·._-]+/g, '');

// 이름 → 주소. 없으면 ''
export function findSite(name) {
  const q = flat(name);
  if (!q) return '';
  return SITES.find((s) => s.names.some((n) => flat(n) === q))?.url ?? '';
}

// 이름 → 호스트(www. 뺌). "유튜브" → 'youtube.com'. 없으면 ''
export function siteHost(name) {
  const url = findSite(name);
  return url ? new URL(url).hostname.replace(/^www\./, '') : '';
}

// 내장 목록에 있는 사이트 주소인지(호스트가 같으면)
export function isKnownSite(href) {
  try {
    const host = new URL(href).hostname.replace(/^www\./, '');
    const hostsOf = (s) => [s.url, s.search].filter(Boolean).map((u) => new URL(u.replace('{q}', 'q')).hostname.replace(/^www\./, ''));
    return SITES.some((s) => hostsOf(s).includes(host)); // 검색 주소 호스트(search.naver.com 등)도 내장 사이트
  } catch {
    return false;
  }
}

// ── 사이트+검색어 ──

const VERB = '(?:검색|찾아|찾기|틀어|재생|보여)';
// "폰에서 네이버 열고 삼성 검색해줘": 앞의 기기 말("폰에서·PC에서")은 사이트가 아니다
const DEVICE = /^\s*(?:폰|핸드폰|휴대폰|스마트폰|pc|피시|컴퓨터|노트북)\s*(?:에서|으로|로)\s+/i;
// "유튜브에서 쫀득 검색해줘", "네이버 들어가서 날씨 찾아줘", "유튜브 들어가서 아이유 틀어줘", "네이버 지도에서 강남역 맛집 찾아줘"
const SITE_SEARCH = new RegExp(`^\\s*(.+?)\\s*(?:에\\s*)?(?:들어가서|들어가|가서|열고|열어서|켜고|켜서|에서)\\s+(.+?)\\s*(?:을|를)?\\s*${VERB}\\S*\\s*[.!~]*\\s*$`);
// "쫀득 검색해줘": 사이트 없이 검색이라고만 하면 구글
const PLAIN_SEARCH = /^\s*(.+?)\s*(?:을|를)?\s*검색\S*\s*[.!~]*\s*$/;
const MAX_QUERY = 100;

const cleanQuery = (q) => q.replace(/^["'“‘]|["'”’]$/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);

// 문장 → { site, query }. 사이트 없이 "검색해줘"면 site ''. 해당하지 않으면 null. 문장을 통째로 검색어로 쓰지 않는다.
export function splitSiteSearch(input) {
  const text = String(input ?? '').replace(DEVICE, '');
  const m = SITE_SEARCH.exec(text);
  if (m && cleanQuery(m[2])) return { site: m[1].trim(), query: cleanQuery(m[2]) };
  const p = PLAIN_SEARCH.exec(text);
  if (p && cleanQuery(p[1])) return { site: '', query: cleanQuery(p[1]) };
  return null;
}

const fill = (template, query) => template.replaceAll('{q}', encodeURIComponent(query));
const hostOf = (url) => new URL(url).hostname.replace(/^www\./, '');
export const googleSearch = (query) => fill('https://www.google.com/search?q={q}', query);
export const siteColonSearch = (url, query) => googleSearch(`site:${hostOf(url)} ${query}`);

// { site, query } → { url, title, label }. 사이트를 찾지 못하면 null(부르는 쪽이 공식 주소를 따로 찾아 siteColonSearch로).
// shops: F30 쇼핑몰 [{ name, url: {q} 템플릿, on }], sites: 즐겨찾기 [{ name, url }]
// query가 있으면 검색 결과, 없으면 첫 화면. 사이트 없이 검색이면 구글, 검색 주소가 없는 사이트는 구글 site: 검색.
export function siteSearch({ site = '', query = '' }, { shops = [], sites = [] } = {}) {
  const label = (name) => (query ? `${name}에서 '${query}' 검색을` : '');
  if (!site) return query ? { url: googleSearch(query), title: `${query} 검색`, label: label('구글') } : null;
  const q = flat(site);
  const entry = SITES.find((s) => s.names.some((n) => flat(n) === q));
  if (entry) {
    const name = entry.names[0];
    if (!query) return { url: entry.url, title: name, label: '' };
    return { url: entry.search ? fill(entry.search, query) : siteColonSearch(entry.url, query), title: `${name} ${query} 검색`, label: label(name) };
  }
  const shop = shops.find((s) => s.on !== false && flat(s.name) === q);
  if (shop) {
    const home = `${new URL(shop.url.replaceAll('{q}', 'x')).origin}/`;
    return query ? { url: fill(shop.url, query), title: `${shop.name} ${query} 검색`, label: label(shop.name) } : { url: home, title: shop.name, label: '' };
  }
  const mine = sites.find((s) => flat(s.name) === q);
  if (mine) return query ? { url: siteColonSearch(mine.url, query), title: `${mine.name} ${query} 검색`, label: label(mine.name) } : { url: mine.url, title: mine.name, label: '' };
  return null;
}
