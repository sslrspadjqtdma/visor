// F46 폰→PC 명령 (서비스 워커): Workers 대기열의 cmd {text, kind}(js/pc-cmd.js)를 AI CMD와 같은 처리 함수로 실행하고 결과를 폰으로 보낸다.
// 대상 탭은 맨 앞 창의 지금 탭, VISOR 페이지(새 탭 HUD 등)면 그 창에서 직전에 본 웹페이지 탭.
// 캡처→사진, 스캔→설명·링크+캡처 사진, PDF→파일, QR→사진+주소, 요약·가격→글, 그 밖은 한 줄. 보낸 것은 INBOX의 보낸 것에 남는다(send-phone.js·telegram.js).
// AI를 쓰는 명령(스캔·요약·가격)은 ai-guard 규칙을 그대로 따른다. 비밀번호 칸에 입력 중이면 캡처하지 않는다.
import { canCapture, fileName, hideFloat, keepForScan, toJpeg } from './capture.js';
import { printPdf } from './pdf.js';
import { drawQrOffscreen } from './speech.js';
import { TYPE_LABELS, cleanQuery, findScan, readPage, saveScan, scanImage, scanWiki } from './scan.js';
import { wikiSentences } from './scan-core.js';
import { pageCard, queryCard, readQuery, readTab } from './price.js';
import { shopLinks } from './phone-button.js';
import { showCard } from './hud-alert.js';
import { muteTabs, readMute } from './mute.js';
import { addTabs } from './session-folder.js';
import { timeLabel } from './sessions.js';
import { duplicateTabs, findTabs, goToTab, idleTabs, minutesLabel, readTabArgs, tabsToClose, readClose } from './tab-tidy.js';
import { recentTabs } from './tab-history.js';
import { runSkill } from './router.js';
import { sendFile, sendLink } from './send-phone.js';
import { sendToPhone } from './telegram.js';

const MAX_TEXT = 15000; // 요약할 본문(background.js와 같은 한도)
const MAX_LIST = 10;
const SWITCH_MS = 400; // 직전 탭으로 바꾼 뒤 화면이 그려질 때까지
const SCREEN_OFF = 'PC 화면이 꺼져 있어 캡처할 수 없어요.';
const fail = (message) => Object.assign(new Error(message), { kind: 'other' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isWebUrl = (url) => /^https?:/i.test(url ?? '');
export const isVisorPage = (url) => /^chrome:\/\/newtab/i.test(url ?? '') || (url ?? '').startsWith(chrome.runtime.getURL(''));

// AI 이용 금지 사이트인지(background.js의 aiBanReason). 시작할 때 background.js가 넣어 준다.
let banReason = async () => '';
export const useBanCheck = (check) => void (banReason = check);

// 페이지 안의 금지 표시(meta·뉴스·공지)는 그 탭에서 ai-guard(콘텐츠 스크립트)로 본다.
async function pageBan(tabId) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: () => globalThis.VisorGuard?.pageReason?.(document) ?? '' });
    return typeof result === 'string' ? result : '';
  } catch {
    return '';
  }
}
const aiBan = async (tab) => (await banReason(tab.url)) || (await pageBan(tab.id));

// ── 대상 탭 ──

export async function frontTab() {
  const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'], populate: true }).catch(() => null);
  return { win, active: win?.tabs?.find((t) => t.active) ?? null };
}

// 그 창에서 지금 탭 바로 전에 본 웹페이지 탭
export async function previousWebTab(windowId, activeId) {
  for (const id of await recentTabs(windowId)) {
    if (id === activeId) continue;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab?.windowId === windowId && isWebUrl(tab.url)) return tab;
  }
  // 기록이 없으면(크롬을 막 켰을 때) 그 창에서 가장 최근에 본 웹페이지 탭
  const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
  return tabs.filter((t) => t.id !== activeId && isWebUrl(t.url)).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0] ?? null;
}

// → { win, tab(웹페이지 탭 또는 null), behind(VISOR 페이지를 보고 있었으면 그 탭) }
async function targetTab() {
  const { win, active } = await frontTab();
  if (!win) return { win: null, tab: null, behind: null };
  if (active && isVisorPage(active.url)) return { win, tab: await previousWebTab(win.id, active.id), behind: active };
  return { win, tab: active && isWebUrl(active.url) ? active : null, behind: null };
}

const needTab = ({ tab }) => {
  if (!tab) throw fail('PC에서 보고 있는 웹페이지 탭이 없어요.');
  return tab;
};

// ── 캡처 ──

// 그 탭(모든 프레임)에서 비밀번호 칸에 입력 중인지
async function passwordFocused(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        let a = document.activeElement;
        while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
        return a instanceof HTMLInputElement && a.type === 'password';
      },
    });
    return results.some((r) => r.result === true);
  } catch {
    return false;
  }
}

// 지금 보이는 화면 PNG data URL. 새 탭 HUD를 보고 있었으면 직전 탭으로 잠깐 바꿔 찍고 되돌린다.
async function shoot(place) {
  const { win, behind } = place;
  const tab = needTab(place);
  if (!canCapture(tab.url)) throw fail('이 페이지는 캡처할 수 없어요.');
  if (win.state === 'minimized' || (await chrome.idle?.queryState(60).catch(() => '')) === 'locked') throw fail(SCREEN_OFF);
  if (await passwordFocused(tab.id)) throw fail('PC에서 비밀번호 칸에 입력 중이라 캡처하지 않았어요.');
  const switched = Boolean(behind);
  try {
    if (switched) {
      await chrome.tabs.update(tab.id, { active: true });
      await wait(SWITCH_MS);
    }
    await hideFloat(tab.id, true);
    return await chrome.tabs.captureVisibleTab(win.id, { format: 'png' });
  } catch (e) {
    console.warn('폰 명령 캡처:', e.message);
    throw fail(SCREEN_OFF);
  } finally {
    await hideFloat(tab.id, false);
    if (switched) await chrome.tabs.update(behind.id, { active: true }).catch(() => {});
  }
}

const blobOf = async (dataUrl) => (await fetch(dataUrl)).blob();
const baseName = (path) => path.split('/').pop();

async function capture(text, place) {
  const png = await shoot(place);
  await keepForScan(png, place.tab); // "방금 찍은 거 스캔"용
  await sendFile(await blobOf(png), baseName(fileName()));
}

// ── 스캔 ── actions.js scan과 같은 순서: 페이지 상품 정보 → 같은 화면 저장 결과 → Gemini 1회. 글과 링크를 보내고 캡처 사진을 붙인다.
async function scan(text, place, signal) {
  const png = await shoot(place);
  const { tab } = place;
  const sendShot = async () => sendFile(await blobOf(png), baseName(fileName('scan')));
  const reason = await aiBan(tab);
  if (reason) {
    await sendToPhone(`AI 이용을 막은 사이트라 스캔하지 않았어요. (${reason})\n캡처만 보내요.`);
    return sendShot();
  }
  const shot = { ...(await toJpeg(png)), url: tab.url, title: tab.title ?? '', tabId: tab.id };
  const screen = await readPage(shot);
  signal.throwIfAborted();
  if (screen?.product?.name) {
    const p = screen.product;
    const read = await readTab(tab.id).catch(() => null);
    const brand = p.brand || read?.brand || '';
    const page = { url: tab.url, model: '', member: 0, unit: null, currency: 'KRW', ...read, name: p.name, brand, categories: [...(p.categories ?? []), ...(read?.categories ?? [])], price: p.price || read?.price || 0 };
    await sendPrice(await pageCard(page, { incognito: tab.incognito, signal, noAi: true, query: cleanQuery(p.name, brand) }), '스캔');
    return sendShot();
  }
  const cached = await findScan(shot.hash, shot.url);
  const found = cached?.result ?? (await scanImage(text, shot, signal, screen?.text ?? ''));
  signal.throwIfAborted();
  if (!cached) await saveScan(shot.hash, shot.url, found);
  const label = TYPE_LABELS[found.type];
  const shown = found.name || found.nameEn;
  const both = found.name && found.nameEn && found.name !== found.nameEn ? `${found.name} (${found.nameEn})` : shown;
  const head = found.unknown ? '누구인지 알 수 없어요.' : shown ? `${label}: ${both}` : `${label} · 이름을 알 수 없어요.`;
  const lines = [`스캔: ${tab.title || tab.url}`, head, ...(!found.unknown && shown && !found.sure ? ['확실하지 않아요.'] : []), found.summary].filter(Boolean);
  if (found.type === 'product' && shown) {
    lines.push('', ...(await shopLinks(await queryCard(shown, found.category))));
  } else if (!found.unknown && shown) {
    const page = await scanWiki(found.name, found.nameEn, signal);
    const summary = page ? wikiSentences(page.extract) : '';
    if (summary) lines.push('', `위키백과: ${summary}`, page.url);
  }
  await sendToPhone(lines.join('\n'), { summary: true });
  await sendShot();
}

// ── PDF·QR ──

async function pdf(text, place) {
  const { filename, data } = await printPdf(needTab(place));
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  await sendFile(new Blob([bytes], { type: 'application/pdf' }), baseName(filename));
}

async function qr(text, place) {
  const tab = needTab(place);
  const png = await drawQrOffscreen(tab.url);
  const host = new URL(tab.url).hostname.replace(/^www\./, '').replace(/[^\w.-]/g, '_');
  await sendFile(await blobOf(png), `visor-qr-${host || 'page'}.png`);
  await sendLink(`${tab.title || tab.url}\n${tab.url}`);
}

// ── 요약 ── 지금 탭 본문을 summarize 스킬로 3줄
function readBody(max) {
  const root = document.querySelector('article') ?? document.querySelector('main') ?? document.body;
  return (root?.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

async function summary(text, place, signal) {
  const tab = needTab(place);
  const reason = await aiBan(tab);
  if (reason) throw fail(`AI 이용을 막은 사이트라 요약하지 않았어요. (${reason})`);
  const [{ result: body } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: readBody, args: [MAX_TEXT] }).catch(() => []);
  if (!body || body.length < 50) throw fail('이 페이지에서 요약할 글을 찾지 못했어요.');
  const data = await runSkill('summarize', body, { json: true, signal });
  const lines = (Array.isArray(data?.lines) ? data.lines : []).filter((l) => typeof l === 'string' && l.trim()).slice(0, 3);
  if (!lines.length) throw fail('요약을 만들지 못했어요. 다시 보내 주세요.');
  const keywords = (Array.isArray(data?.keywords) ? data.keywords : []).filter((k) => typeof k === 'string').slice(0, 3);
  await sendToPhone([`요약: ${tab.title || tab.url}`, ...lines.map((l) => `- ${l.trim()}`), keywords.length ? `키워드: ${keywords.join(', ')}` : '', tab.url].filter(Boolean).join('\n'), { summary: true });
}

// ── 가격 비교 ── actions.js price와 같은 카드. PC HUD에도 띄우고 폰에는 글과 쇼핑몰 링크
async function sendPrice(card, what = '가격 비교') {
  await showCard(card, { id: `pc-cmd:${card.key}`, title: 'PRICE CHECK', message: card.heading });
  const links = await shopLinks(card);
  await sendToPhone([`${what}: ${card.heading}`, ...card.lines, ...(links.length ? ['', ...links] : [])].join('\n'), { summary: true });
}

async function price(text, place, signal) {
  const query = readQuery(text);
  if (query) return sendPrice(await queryCard(query));
  const tab = needTab(place);
  const banned = Boolean(await aiBan(tab)); // 막은 사이트면 AI 없이 페이지 정보만
  const page = await readTab(tab.id).catch(() => null);
  if (!page) throw fail('이 페이지에서 상품 정보를 읽지 못했어요.');
  await sendPrice(await pageCard(page, { incognito: tab.incognito, signal, noAi: banned }));
}

// ── 한 줄 결과 ──

async function session(text, place) {
  const tab = needTab(place);
  const named = text.match(/['"‘“]?([^\s'"‘’“”]{1,40})['"’”]?\s*세션에/)?.[1] ?? '';
  const name = /^(?:지금|이|현재|그|새)$/.test(named) || !named ? `세션 ${timeLabel(Date.now())}` : named;
  const { name: saved, count, added } = await addTabs(name, [{ title: tab.title || tab.url, url: tab.url }]);
  await sendToPhone(added ? `'${saved}' 세션에 저장했어요. (탭 ${count}개)\n${tab.title || tab.url}` : `'${saved}' 세션에 이미 있어요.\n${tab.title || tab.url}`);
}

async function mute(text, place) {
  const { lines } = await muteTabs(readMute(text), place.tab);
  await sendToPhone(lines.join('\n'));
}

// 찾기는 한 줄(하나면 그 탭으로 간다), 중복·오래된 탭은 닫을 탭을 돌려준다(phone-queue.js가 닫고 [되돌리기]를 보낸다).
async function tabs(text, place) {
  const { action, query, minutes } = readTabArgs(text);
  if (action === 'close') return { close: await tabsToClose(readClose(text) ?? { query }, place.tab) };
  if (action === 'dedupe') {
    const list = await duplicateTabs(place.tab);
    return { close: { tabs: list, why: '같은 주소로 겹친 탭이 없어요. 고정한 탭·소리 나는 탭·지금 탭은 빼고 봤어요.' } };
  }
  if (action === 'idle') {
    const list = await idleTabs(minutes, place.tab);
    return { close: { tabs: list, why: `${minutesLabel(minutes)} 넘게 안 본 탭이 없어요. 고정한 탭·소리 나는 탭·지금 탭은 빼고 봤어요.` } };
  }
  if (!query) throw fail('찾을 탭의 이름을 함께 보내 주세요. 예: 유튜브 탭 찾아줘');
  const found = await findTabs(query);
  if (!found.length) return void (await sendToPhone(`PC에서 '${query}' 탭을 찾지 못했어요.`));
  await goToTab(found[0]);
  const more = found.slice(1, MAX_LIST).map((t) => `- ${t.title || t.url}`);
  await sendToPhone([`PC에서 '${query}' 탭으로 이동했어요.`, found[0].title || found[0].url, ...(more.length ? ['', `같은 이름의 탭 ${found.length - 1}개 더:`, ...more] : [])].join('\n'));
}

const RUN = { capture, scan, pdf, qr, summary, price, session, mute, tabs };

// job: { id, payload: { text, kind } } → 닫을 탭이 있으면 { close: { tabs, why } }. 실패하면 이유를 폰에 보낸다.
export async function runPcCommand(job) {
  const { text = '', kind = '' } = job.payload ?? {};
  const run = RUN[kind];
  if (!run) return null;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 90000);
  try {
    return (await run(String(text), await targetTab(), stop.signal)) ?? null;
  } catch (e) {
    console.warn('폰→PC 명령:', kind, e.message);
    await sendToPhone(e.kind ? e.message : 'PC에서 명령을 처리하지 못했어요. 다시 보내 주세요.').catch(() => {});
    return null;
  } finally {
    clearTimeout(timer);
  }
}
