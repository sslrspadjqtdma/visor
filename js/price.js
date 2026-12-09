// F30 가격 비교: 지금 보는 상품 페이지만 읽고, 가격을 기록하고, 쇼핑몰 검색 버튼이 있는 카드를 만든다.
// 다른 쇼핑몰은 사용자가 버튼을 눌러야 열고, 열어도 읽지 않는다. 화면을 쓰지 않아 새 탭·사이드 패널·서비스 워커가 함께 쓴다.
import '../content/ai-guard.js';
import { get, update } from './storage.js';
import { runSkill } from './router.js';
import { GeminiError } from './gemini.js';
import { clock } from './hud-alert.js';
import { CATEGORIES, isCategory, matchCategory, OTHER } from './categories.js';
import { comparePrices } from './price-match.js';
import { getShops, handles, shopNamer } from './shops.js';
import { dateKey, dateParts } from './utils.js';

export const MAX_PRICES = 200;
export const MAX_QUERY = 60;
export const CARD_KEY = 'price'; // 한 탭에 가격 카드는 1장
const LONG_NAME = 30; // 이보다 길면 Gemini로 줄인다

const isWeb = (url) => /^https?:\/\//i.test(url ?? '');
const oneLine = (text, max) => text.replace(/\s+/g, ' ').trim().slice(0, max).trim();

// ── 상품 주소 ── 같은 상품을 알아보도록 광고·검색 경로를 적은 값은 뺀다.

const TRACKING =
  /^(utm_.+|\w*clid|srsltid|napm|nl-.+|n_.+|nt_.+|ref|ref_|referrer|source|sourcetype|src|q|query|keyword|keywords|search\w*|rank|itemscount|trtypecd|trctgrno|clickeventid|trackingid|traceid|spm|scm|pvid|algo_.+|aff_.+|gps-id|pdp_.+|sprefix|crid|qid|sr|dib|dib_tag|pd_rd_.+|pf_rd_.+|content-id|_encoding)$/i;

export function productKey(href) {
  const url = new URL(href);
  const asin = /(^|\.)amazon\./.test(url.hostname) && url.pathname.match(/\/(?:dp|gp\/product)\/(\w{10})/)?.[1];
  if (asin) return `${url.origin}/dp/${asin}`;
  const params = [...url.searchParams].filter(([name]) => !TRACKING.test(name)).sort(([a], [b]) => (a < b ? -1 : 1));
  const search = new URLSearchParams(params).toString();
  return url.origin + url.pathname + (search && `?${search}`);
}

// ── 가격 글 ──

export function money(price, currency) {
  if (currency === 'KRW') return `${price.toLocaleString('ko-KR')}원`;
  try {
    return price.toLocaleString('ko-KR', { style: 'currency', currency });
  } catch {
    return `${price.toLocaleString('ko-KR')} ${currency}`;
  }
}

// 직접 입력한 '12,900원' → 12900. 읽을 수 없으면 0
export function readMoney(text) {
  const plain = String(text ?? '').replace(/[\s,₩￦$원]/g, '');
  const price = /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : 0;
  return price <= 1e10 ? price : 0;
}

const monthDay = (at) => dateParts(new Date(at)).slice(1).join('/');

function difference(now, before, currency) {
  if (now === before) return '변동 없음';
  const diff = Math.round(Math.abs(now - before) * 100) / 100;
  return `${now < before ? '▼' : '▲'}${money(diff, currency)}`;
}

// '지난번(12/3) 32,000원 ▼2,000원'
export const lastLine = ({ price, currency, last }) =>
  last ? `지난번(${monthDay(last.at)}) ${money(last.price, currency)} ${difference(price, last.price, currency)}` : '';

// ── 가격 기록 ── [{ url, name, brand, model, query, category, price, member, unit, currency, at, last: { price, at } | null, watch }] 최근에 본 상품이 앞
// price는 일반판매가로, 지난번과 비교할 때도 이것만 본다. member는 회원가(없으면 0), unit은 단위 가격({ price, per: '100ml' } | null).
// query와 category는 AI가 정한 것

// 오래된 것부터 지우되 관심 상품은 나중에 지운다.
function trim(list) {
  const extra = list.length - MAX_PRICES;
  if (extra <= 0) return list;
  const drop = new Set(list.slice(1).filter((p) => !p.watch).slice(-extra));
  return list.filter((p) => !drop.has(p)).slice(0, MAX_PRICES);
}

// 같은 날 같은 가격으로 다시 보면 '지난번'은 그대로 둔다. → { item, changed: 지난번과 가격이 달라졌는지 }
export async function record({ url, name, brand = '', model = '', price, member = 0, unit = null, currency }) {
  const key = productKey(url);
  let result;
  await update('prices', (list) => {
    const old = list.find((p) => p.url === key);
    const same = old?.currency === currency ? old : null; // 통화가 바뀌면 비교하지 않는다
    const at = Date.now();
    const again = same?.price === price && dateKey(new Date(same.at)) === dateKey(new Date(at));
    let last = same && { price: same.price, at: same.at };
    if (again) last = same.last;
    const { query = '', category = '' } = old?.name === name ? old : {};
    const item = { url: key, name, brand, model, query, category, price, member, unit, currency, at, last, watch: old?.watch ?? false };
    result = { item, changed: Boolean(same) && same.price !== price };
    return trim([item, ...list.filter((p) => p !== old)]);
  });
  return result;
}

const edit = (url, patch) => update('prices', (list) => list.map((p) => (p.url === url ? { ...p, ...patch(p) } : p)));

// 관심 상품을 켜고 끈다. → 바뀐 상태
export async function toggleWatch(url) {
  const list = await edit(url, (p) => ({ watch: !p.watch }));
  return list.find((p) => p.url === url)?.watch ?? false;
}

export async function findWatched(href) {
  const key = productKey(href);
  return (await get('prices')).find((p) => p.url === key && p.watch) ?? null;
}

// ── 직접 고른 카테고리 ── 상품 주소마다 마지막에 고른 것을 기억한다.

async function pickedCategory(url) {
  return (await get('priceCategories')).find((c) => c.url === url)?.category ?? '';
}

export function rememberCategory(url, category) {
  return update('priceCategories', (list) => [{ url, category }, ...list.filter((c) => c.url !== url)].slice(0, MAX_PRICES));
}

// ── AI가 정한 검색어·카테고리 ── 상품 주소마다 적어 두고, 같은 상품에는 AI를 다시 쓰지 않는다.

async function savedQuery(url) {
  return (await get('priceQueries')).find((q) => q.url === url);
}

function saveQuery(url, query, category) {
  return update('priceQueries', (list) => [{ url, query, category }, ...list.filter((q) => q.url !== url)].slice(0, MAX_PRICES));
}

// ── 페이지 읽기 ──

// 탭의 맨 바깥 페이지를 읽는다. picked: 고른 글. null이면 그 페이지에서 고른 것을 본다.
export async function readTab(tabId, picked = null) {
  const inject = (details) => chrome.scripting.executeScript({ target: { tabId }, ...details });
  try {
    await inject({ files: ['content/price-read.js'] });
    const [{ result }] = await inject({ func: (text) => globalThis.VisorPrice.read(document, text), args: [picked] });
    if (!isWeb(result?.url)) throw new Error('웹페이지가 아님');
    return result;
  } catch (e) {
    console.warn('가격 읽기:', e.message);
    throw new GeminiError('other', '이 페이지는 읽을 수 없어요. 상품 페이지에서 다시 눌러 주세요.');
  }
}

// ── 검색용 이름과 카테고리 ──

// AI 없이 줄이기: 괄호 속 문구를 빼고 앞부분만
function cutName(name) {
  const bare = oneLine(name.replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' '), 200) || oneLine(name, 200);
  if (bare.length <= LONG_NAME) return bare;
  const cut = bare.slice(0, LONG_NAME + 1);
  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : bare.slice(0, LONG_NAME)).trim();
}

// 카테고리는 직접 고른 것 → 페이지의 분류 → 그 주소에 AI가 정해 둔 것 → hint(라우터가 읽은 것) 순.
// 검색어나 카테고리를 모를 때만 Gemini를 한 번 부르고, 상품명만 보낸다. 키가 없거나 실패하면 이름 앞부분과 '기타'로 한다.
// noAi면 Gemini를 부르지 않는다(F36 스캔 1단계).
// named는 부르는 쪽이 정한 검색어(F36 스캔 1단계).
async function understand({ name, brand, url, categories }, { key, item, hint, signal, noAi = false, named = '' }) {
  const full = brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${name}` : name;
  const saved = key ? await savedQuery(key) : null;
  const category = (key && (await pickedCategory(key))) || matchCategory(categories ?? []) || saved?.category || item?.category || (isCategory(hint) ? hint : '');
  const query = named || saved?.query || (full.length <= LONG_NAME ? full : item?.query);
  if (query && category) {
    if (item && saved && item.query !== saved.query) await edit(item.url, () => ({ query: saved.query })); // 같은 상품을 찾을 때 쓴다
    return { query, category };
  }
  const plain = { query: query || cutName(full), category: category || OTHER };
  if (noAi || !(await get('settings')).geminiKey || globalThis.VisorGuard.listReason(new URL(url).hostname)) return plain;
  try {
    const data = await runSkill('price', full, { signal, json: true, temperature: 0 });
    const short = typeof data?.query === 'string' ? oneLine(data.query, MAX_QUERY) : '';
    const guess = isCategory(data?.category) ? data.category : OTHER;
    const made = query || short || plain.query;
    if (key) await saveQuery(key, made, guess);
    if (item) await edit(item.url, () => ({ query: made, category: guess }));
    return { query: made, category: category || guess };
  } catch (e) {
    if (signal?.aborted || !e.kind) throw e;
    return plain;
  }
}

// ── 카드 ── 모양은 F27 알림 카드(content/mail-card.js). 버튼은 서비스 워커(js/price-alert.js)가 처리한다.

export const watchLabel = (on) => (on ? '★ 관심 상품' : '☆ 관심 상품');

// 카드에서 카테고리에 따라 바뀌는 부분. url은 상품 주소로, 없으면(이름만 말했거나 시크릿 창) 아무것도 기억하지 않는다.
// expanded면 그 카테고리를 다루지 않는 쇼핑몰도 보여 준다.
export async function shopParts({ query, category, url = '', expanded = false }) {
  const [settings, prices] = await Promise.all([get('settings'), get('prices')]);
  const on = getShops(settings).filter((s) => s.on);
  const fit = on.filter((s) => handles(s, category));
  const shown = expanded ? [...fit, ...on.filter((s) => !fit.includes(s))] : fit;
  const item = url && prices.find((p) => p.url === url);

  const buttons = shown.map(({ id, name }) => ({ label: name, type: 'openShop', data: { id, query }, keep: true }));
  if (shown.length < on.length) buttons.push({ label: '다른 쇼핑몰도 보기', type: 'priceShops', data: { query, category, url, expanded: true }, keep: true });
  if (shown.length > 1) buttons.push({ label: '모두 열기', type: 'openAllShops', data: { query, ids: shown.map((s) => s.id) }, keep: true });
  if (item) buttons.push({ label: watchLabel(item.watch), type: 'watchPrice', data: { url }, keep: true });

  let note = '';
  if (!on.length) note = '켜 둔 쇼핑몰이 없어요. 설정의 [가격 비교 쇼핑몰]에서 켜 주세요.';
  else if (!shown.length) note = '이 카테고리를 다루는 쇼핑몰이 없어요.';
  return { select: { label: '카테고리', value: category, options: CATEGORIES, type: 'priceShops', data: { query, url } }, buttons, note };
}

async function makeCard(parts, { heading = parts.query, lines = [] } = {}) {
  return { key: CARD_KEY, title: 'PRICE CHECK', time: clock(), heading, lines, ...(await shopParts(parts)), sticky: true };
}

// ── 내가 본 가격 ── 가격 기록에 있는 같은 상품을 쇼핑몰별로. 새로 읽어 오지 않는다.

function seenDay(at) {
  const date = new Date(at);
  if (dateKey(date) === dateKey(new Date())) return '오늘';
  const [year] = dateParts(date);
  return year === dateParts()[0] ? monthDay(at) : `${year}/${monthDay(at)}`;
}

// 카드에 그릴 { title, rows: [{ shop, name, price, unit, day, best }] }. 견줄 것이 없으면 null
async function seenPrices(product) {
  const [settings, prices] = await Promise.all([get('settings'), get('prices')]);
  const found = comparePrices(product, prices, shopNamer(settings));
  if (!found) return null;
  const { unit, rows } = found;
  return {
    title: unit ? `내가 본 가격 · 용량이 달라 ${unit}당 비교` : '내가 본 가격',
    rows: rows.map(({ shop, name, price, currency, unitPrice, at, now, best }) => ({
      shop,
      name,
      price: money(price, currency),
      unit: unit ? `${unit}당 ${money(currency === 'KRW' ? Math.round(unitPrice) : Math.round(unitPrice * 100) / 100, currency)}` : '',
      day: now ? '지금' : seenDay(at),
      best,
    })),
  };
}

// 이름만으로
export async function queryCard(query, category) {
  const name = oneLine(query, MAX_QUERY);
  const card = await makeCard({ query: name, category: isCategory(category) ? category : OTHER });
  return { ...card, seen: await seenPrices({ name }) };
}

// 읽은 페이지로. 시크릿 창에서는 기록하지 않는다.
export async function pageCard(page, { incognito = false, hint = '', signal, noAi = false, query: named = '' } = {}) {
  const key = incognito ? '' : productKey(page.url);
  const item = page.price && !incognito ? (await record(page)).item : null;
  const { price, member, unit, currency } = page;
  const { query, category } = await understand(page, { key, item, hint, signal, noAi, named });
  const before = !price && key ? (await get('prices')).find((p) => p.url === key) : null; // 전에 직접 입력한 값 등
  const lines = [
    price ? `${member ? '일반판매가 ' : ''}${money(price, currency)}` : '이 페이지에서 가격을 읽지 못했어요.',
    member ? `회원가 ${money(member, currency)}` : '',
    unit ? `${unit.per}당 ${money(unit.price, currency)}` : '',
    item ? lastLine(item) : '',
    before ? `지난번(${monthDay(before.at)}) ${money(before.price, before.currency)}` : '',
    page.model ? `모델 ${page.model}` : '',
    query === page.name ? '' : `검색어: ${query}`,
  ].filter(Boolean);
  const card = await makeCard({ query, category, url: key }, { heading: page.name, lines });
  // 가격을 읽지 못했으면 직접 입력받는다. 시크릿 창에서는 기록하지 않으므로 두지 않는다.
  const { url, name, brand, model, categories } = page;
  const input = { label: currency === 'KRW' ? '가격 직접 입력 (원)' : `가격 직접 입력 (${currency})`, type: 'enterPrice', data: { page: { url, name, brand, model, categories, unit, currency } } };
  return { ...card, input: price || !key ? null : input, seen: await seenPrices({ ...page, url: productKey(page.url), query }) };
}

export async function tabCard({ id, incognito }, { signal, text = null } = {}) {
  return pageCard(await readTab(id, text), { incognito, signal });
}

// ── 놓은 글 (사이드 패널) ──

const PRICE_WORDS = /[₩￦] *\d[\d,]*|\d[\d,]* *만? *원|\d+ *%|판매가|회원가|일반가|할인가|정가|특가|최저가|가격|무료배송|배송비|쿠폰|적립/g;
let asked = null; // 마지막에 AI로 줄인 이름. 요약과 가격 비교를 오가도 다시 부르지 않는다.

// 상품 페이지에서 고른 글로. 그 페이지의 상품명이나 가격이면 그 상품을, 다른 상품명이면 그 이름을 찾는다.
// banned면 AI 없이 한다.
export async function textCard(text, { id, incognito }, { banned = false } = {}) {
  const page = await readTab(id, text);
  const name = oneLine(text.replace(PRICE_WORDS, ' '), 100);
  const words = name.split(' ').filter((w) => flat(w));
  const whole = flat(`${page.brand}${page.name}`);
  const about = words.filter((w) => whole.includes(flat(w))).length >= words.length * 0.6;
  if (about || name.replace(/[^\p{L}]/gu, '').length < 2) return pageCard(page, { incognito });
  if (banned) return queryCard(cutName(name));
  if (asked?.name !== name) asked = { name, ...(await understand({ name, brand: '', url: page.url, categories: [] }, { key: '', item: null })) };
  return queryCard(asked.query, asked.category);
}

// 그 탭이 상품 페이지인지: JSON-LD Product가 있거나 쇼핑몰 16곳
export async function isProductTab(tabId) {
  const inject = (details) => chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, ...details });
  try {
    await inject({ files: ['content/price-read.js'] });
    const [{ result }] = await inject({ func: () => Boolean(globalThis.VisorPrice.isProductPage?.()) });
    return result === true;
  } catch {
    return false; // 크롬 설정 화면처럼 읽을 수 없는 페이지
  }
}

// ── price 스킬 ──

const flat = (text) => text.toLowerCase().replace(/\s+/g, '');
const ASK = /\s*(?:최저가|최저\s*가격|가격\s*비교|가격|얼마|제일\s*싼|가장\s*싼|싼\s*곳).*$/;
const THIS = /^(?:이거|이것|이|그거|저거|요거|여기|지금)?\s*(?:보는|보고\s*있는)?\s*(?:상품|제품|물건|거|것|페이지)?$/;

// 찾을 상품 이름. "이거"처럼 이름이 없으면 ''. args는 라우터가 읽은 { query }.
export function readQuery(text, args) {
  const picked = typeof args?.query === 'string' ? oneLine(args.query, MAX_QUERY) : '';
  const name = picked && flat(text).includes(flat(picked)) ? picked : oneLine(text.replace(ASK, ''), MAX_QUERY);
  return THIS.test(name) ? '' : name;
}

// 말한 이름의 낱말이 모두 상품명에 있는지
export const isSameProduct = (query, { name, brand }) =>
  query.split(/\s+/).every((word) => flat(`${brand}${name}`).includes(flat(word)));
