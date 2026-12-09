// F30 가격 비교 쇼핑몰: 검색 주소 템플릿({q}에 검색어). 설정에서 켜고 끄고, 순서를 바꾸고, 고치고, 더한다.
// settings.shops가 null이면 아래 기본 목록을 쓴다. [{ id, name, url, on, tags }] tags는 다루는 카테고리들, 종합이면 ALL
import { isCategory } from './categories.js';
import { normalizeUrl } from './utils.js';

export const MAX_SHOPS = 40;
export const MAX_NAME = 20;

export const ALL = 'all';

const PRICE_SITE = ['디지털·가전', '생활·주방', '스포츠·레저', '자동차용품', '유아·완구'];
const FASHION = ['패션·의류', '신발·잡화', '뷰티', '스포츠·레저'];
const HOUSE = ['가구·인테리어', '생활·주방', '디지털·가전', '반려동물'];
const FOOD = ['식품', '건강식품', '뷰티', '생활·주방', '반려동물'];

// 태그를 적지 않은 곳은 종합
const BUILT_IN = [
  ['danawa', '다나와', 'https://search.danawa.com/dsearch.php?query={q}', PRICE_SITE],
  ['enuri', '에누리', 'https://www.enuri.com/search.jsp?keyword={q}', PRICE_SITE],
  ['naver', '네이버쇼핑', 'https://search.shopping.naver.com/search/all?query={q}'],
  ['coupang', '쿠팡', 'https://www.coupang.com/np/search?q={q}'],
  ['11st', '11번가', 'https://search.11st.co.kr/pc/total-search?kwd={q}'],
  ['gmarket', 'G마켓', 'https://www.gmarket.co.kr/n/search?keyword={q}'],
  ['auction', '옥션', 'https://www.auction.co.kr/n/search?keyword={q}'],
  ['ssg', 'SSG닷컴', 'https://www.ssg.com/search.ssg?target=all&query={q}'],
  ['lotteon', '롯데ON', 'https://www.lotteon.com/search/search/search.ecn?render=search&platform=pc&q={q}'],
  ['musinsa', '무신사', 'https://www.musinsa.com/search/goods?keyword={q}', FASHION],
  ['29cm', '29CM', 'https://shop.29cm.co.kr/search?keyword={q}', FASHION],
  ['ohouse', '오늘의집', 'https://ohou.se/productions/feed?query={q}', HOUSE],
  ['kurly', '컬리', 'https://www.kurly.com/search?sword={q}', FOOD],
  ['aliexpress', '알리익스프레스', 'https://ko.aliexpress.com/w/wholesale.html?SearchText={q}'],
  ['temu', '테무', 'https://www.temu.com/search_result.html?search_key={q}'],
  ['amazon', '아마존', 'https://www.amazon.com/s?k={q}'],
];

const builtInTags = new Map(BUILT_IN.map(([id, , , tags = ALL]) => [id, tags]));
export const isBuiltIn = ({ id }) => builtInTags.has(id);

// 태그가 생기기 전에 저장한 목록에는 기본 태그를 채운다.
export const getShops = ({ shops }) =>
  (shops ?? BUILT_IN.map(([id, name, url]) => ({ id, name, url, on: true }))).map((s) => ({ ...s, tags: s.tags ?? builtInTags.get(s.id) ?? ALL }));

// 그 카테고리를 다루는 쇼핑몰인지. 그 상품의 재고가 있다는 뜻은 아니다.
export const handles = ({ tags }, category) => tags === ALL || tags.includes(category);

const isTags = (v) => v === undefined || v === ALL || (Array.isArray(v) && v.every(isCategory));

// 쓸 수 있는 템플릿이면 다듬은 주소, 아니면 null. {q}는 사이트 이름이 아니라 그 뒤에 있어야 한다.
export function readTemplate(text) {
  const template = text.trim();
  if (!template.includes('{q}')) return null;
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(template) ? template : `https://${template}`;
  const [a, b] = ['x', 'yy'].map((q) => normalizeUrl(full.replaceAll('{q}', q)));
  return a && b && new URL(a).origin === new URL(b).origin ? full : null;
}

export const shopUrl = ({ url }, query) => url.replaceAll('{q}', encodeURIComponent(query));

// 주소 → 쇼핑몰 이름. 목록에 없는 곳은 사이트 주소. 네이버쇼핑의 상품은 스마트스토어·브랜드스토어에 있다.
export function shopNamer(settings) {
  const shops = getShops(settings).map(({ id, name, url }) => ({
    name,
    hosts: [new URL(url.replaceAll('{q}', 'x')).hostname.replace(/^(www|m|search|shop|ko)\./, ''), ...(id === 'naver' ? ['smartstore.naver.com', 'brand.naver.com'] : [])],
  }));
  return (href) => {
    const { hostname } = new URL(href);
    return shops.find(({ hosts }) => hosts.some((h) => hostname === h || hostname.endsWith(`.${h}`)))?.name ?? hostname.replace(/^(www|m)\./, '');
  };
}

// 백업에서 읽은 목록을 확인한다.
export const isShops = (v) =>
  v === null ||
  (Array.isArray(v) &&
    v.length <= MAX_SHOPS &&
    v.every((s) => [s?.id, s?.name, s?.url].every((t) => typeof t === 'string') && typeof s.on === 'boolean' && isTags(s.tags) && readTemplate(s.url) === s.url));
