// F30 가격 비교 (서비스 워커): 카드의 버튼, 이미지 오른쪽 클릭 메뉴, 관심 상품의 가격 변화 알림.
// 쇼핑몰은 사용자가 버튼을 눌렀을 때만 연다. 관심 상품은 사용자가 그 페이지를 다시 열었을 때만 읽는다.
import { get } from './storage.js';
import { createSendMenu } from './send-phone-menu.js';
import { clock, showCard, showOnTab } from './hud-alert.js';
import { logAlert } from './alert-inbox.js';
import { GeminiError } from './gemini.js';
import { getShops, shopUrl } from './shops.js';
import { isCategory } from './categories.js';
import { CARD_KEY, findWatched, lastLine, MAX_QUERY, money, pageCard, productKey, readMoney, readTab, record, rememberCategory, shopParts, tabCard, toggleWatch, watchLabel } from './price.js';
import { lensUrl } from './lens.js';

const MENU = 'visor-lens';
const RETRY_MS = [0, 1500, 3000]; // 가격이 늦게 채워지는 페이지

const fail = (message) => new GeminiError('other', message);

function checkQuery(query) {
  if (typeof query !== 'string' || !query || query.length > MAX_QUERY) throw fail('검색어가 없어요.');
}

async function shopUrls(query, pick) {
  checkQuery(query);
  const shops = getShops(await get('settings')).filter(pick);
  if (!shops.length) throw fail('설정에서 끄거나 지운 쇼핑몰이에요.');
  return shops.map((shop) => shopUrl(shop, query));
}

// 누른 탭 바로 옆. 사이드 패널처럼 탭이 아니면 맨 뒤에 연다.
const nextTo = (tab) => (tab?.id > 0 ? { windowId: tab.windowId, index: tab.index + 1 } : {});

export const PRICE_HANDLERS = {
  // 웹페이지의 [가격 비교]: 누른 탭을 읽어 그 탭에 카드를 띄운다.
  async priceCheck({ text }, { tab }) {
    if (!tab) throw fail('상품 페이지에서 눌러 주세요.');
    const card = await tabCard(tab, { text: typeof text === 'string' && text ? text : null });
    await showOnTab(tab.id, card);
    logAlert(card).catch((e) => console.warn('알림함:', e.message));
  },
  async openShop({ id, query }, { tab }) {
    const [url] = await shopUrls(query, (s) => s.on && s.id === id);
    await chrome.tabs.create({ url, ...nextTo(tab) });
  },
  // 카드에 보이는 쇼핑몰만 연다.
  async openAllShops({ query, ids }, { tab }) {
    await chrome.windows.create({ url: await shopUrls(query, (s) => s.on && ids.includes(s.id)), focused: true, incognito: Boolean(tab?.incognito) });
  },
  // 카테고리를 바꾸거나(value) [다른 쇼핑몰도 보기]를 눌렀다. 카드를 다시 그릴 내용을 돌려준다.
  async priceShops({ query, category, url, expanded, value }) {
    checkQuery(query);
    const next = value ?? category;
    if (!isCategory(next)) throw fail('없는 카테고리예요.');
    const key = typeof url === 'string' && /^https?:/.test(url) ? url : '';
    if (value && key) await rememberCategory(key, value);
    return shopParts({ query, category: next, url: key, expanded: expanded === true });
  },
  // [가격 직접 입력]: 입력한 값을 기록하고 새 카드를 돌려준다.
  async enterPrice({ page, value }) {
    const price = readMoney(value);
    if (!price) throw fail('가격을 숫자로 입력하세요. 예: 12,900');
    if (!/^https?:/.test(page?.url) || !page.name) throw fail('상품 페이지에서 다시 눌러 주세요.');
    return { card: await pageCard({ ...page, price }) };
  },
  watchPrice: async ({ url }) => watchLabel(await toggleWatch(url)), // 버튼의 새 글자
};

// ── 관심 상품 ──

async function readPrice(tabId, key) {
  for (const wait of RETRY_MS) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    const page = await readTab(tabId, '');
    if (productKey(page.url) !== key) return null; // 그사이 다른 페이지로 옮겼다
    if (page.price) return page;
  }
  return null;
}

export async function revisit(tabId, { url, incognito }) {
  if (incognito || !/^https?:/.test(url ?? '')) return;
  const watched = await findWatched(url);
  const page = watched && (await readPrice(tabId, watched.url));
  if (!page) return;
  const { item, changed } = await record(page);
  if (!changed) return;
  const now = money(item.price, item.currency);
  const buttons = [{ label: watchLabel(item.watch), type: 'watchPrice', data: { url: item.url }, keep: true }];
  await showCard(
    { key: CARD_KEY, title: 'PRICE CHANGED', time: clock(), heading: item.name, lines: [now, lastLine(item)], buttons },
    { id: `price:${item.url}`, title: item.name, message: `${now}\n${lastLine(item)}` },
  );
}

export function initPrice() {
  // 이미지 오른쪽 클릭 → Google 렌즈
  chrome.runtime.onInstalled.addListener(async () => {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({ id: MENU, title: '비슷한 상품 찾기', contexts: ['image'] });
    createSendMenu(); // PC→폰 보내기: 이미지·링크·페이지
  });
  chrome.contextMenus.onClicked.addListener(async ({ menuItemId, srcUrl }, tab) => {
    if (menuItemId !== MENU) return;
    const url = lensUrl(srcUrl);
    if (url) return chrome.tabs.create({ url, ...nextTo(tab) });
    const heading = '이 이미지는 찾을 수 없어요.';
    const line = '인터넷 주소(http·https)가 있는 이미지만 찾을 수 있어요.';
    await showCard(
      { title: 'IMAGE SEARCH', time: clock(), heading, lines: [line], buttons: [], failed: true },
      { id: MENU, title: heading, message: line },
    );
  });

  chrome.tabs.onUpdated.addListener((tabId, { status }, tab) => {
    if (status === 'complete') revisit(tabId, tab).catch((e) => console.warn('관심 상품:', e.message));
  });
}
