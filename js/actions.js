// 라우터가 고른 스킬을 실행하고, 결과를 피드 추가 같은 동작으로 옮긴다.
import { pickSkill, runSkill } from './router.js';
import { addSchedules, guessLine, answerQuestion, searchVault, tellWeather } from './skills.js';
import { WIKI_NOTICE, askWiki } from './wiki.js';
import { wikiSentences } from './scan-core.js';
import { TYPE_LABELS, cleanQuery, findScan, getShot, readPage, saveScan, scanImage, scanWiki } from './scan.js';
import { itemLabel, recall } from './recall.js';
import { openList } from './list-popup.js';
import { readFx, tellFx } from './fx.js';
import { feedDoc, feedReply, tellFeed } from './feeds.js';
import { NO_REMINDERS, cancelReminders, listReminders, remindReply, runRemind, whenLabel } from './reminders.js';
import { runMemo } from './memo.js';
import { makeQr } from './qr.js';
import { makeCalc } from './calc.js';
import { session } from './session-view.js';
import { viewedTab } from './sessions.js';
import { muteTabs, readMute } from './mute.js';
import { closeChosen, closeTabs, duplicateTabs, findTabs, goToTab, idleLabel, idleTabs, minutesLabel, readClose, readTabArgs, restoreTabs, tabsToClose } from './tab-tidy.js';
import { siteColonSearch, siteSearch, splitSiteSearch } from './site-list.js';
import { getShops } from './shops.js';
import { isSameProduct, pageCard, queryCard, readQuery, readTab, tabCard } from './price.js';
import { showCardHere } from './mail-view.js';
import { fillForm } from './schedule.js';
import { addItem, changeTime } from './schedule-data.js';
import { readTodo, todoReply } from './todo-cmd.js';
import { flipTime } from './when.js';
import { ROUTINES } from './routines.js';
import { get, onChange } from './storage.js';
import { isTrusted, trust, openSite, searchWeb } from './sites.js';
import { docView, listView, showVault } from './vault-view.js';
import { phoneButton } from './phone-button.js';
import { sendPageLink } from './send-phone.js';
import { shopLinks } from './phone-button.js';
import { lastResult, sendToPhone } from './telegram.js';
import { hideResponse, showResponse } from './response.js';
import { download, group, history, quota, read, reopen, split } from './browser-cmd.js';
import { runDailyHud } from './daily-hud.js';
import { el, normalizeUrl } from './utils.js';

// 오전·오후를 짐작해 넣은 일정: "오후 2시로 넣었어요 [오전으로 바꾸기]"
function guessRow(item, many) {
  let { time } = item;
  const label = el('span', { textContent: guessLine(item, many) });
  const button = el('button', { type: 'button', className: 'search-more' });
  const draw = () => (button.textContent = `${time < '12:00' ? '오후' : '오전'}로 바꾸기`.replace('오전로', '오전으로'));
  button.addEventListener('click', async () => {
    const next = flipTime(time);
    button.disabled = true;
    try {
      const changed = await changeTime(item.id, time, next);
      if (!changed) {
        label.textContent = '그사이 일정이 바뀌었어요. 일정 목록에서 확인해 주세요.';
        return button.remove();
      }
      time = next;
      label.textContent = guessLine({ ...item, time }, many).replace('넣었어요', '바꿨어요');
      draw();
    } catch (e) {
      label.textContent = e.message;
    }
    button.disabled = false;
  });
  draw();
  return el('div', {}, label, ' ', button);
}

async function schedule(text, signal) {
  const { lines, bad, guessed } = await addSchedules(text, signal);
  if (bad.length) {
    lines.push(fillForm(bad[0]) ? '일정 입력 칸을 확인하고 추가를 눌러 주세요.' : '날짜나 시간을 넣어 다시 말해 주세요.');
  }
  const error = bad.length > 0;
  const message = lines.join('\n');
  if (!guessed.length) return { message, error };
  const many = guessed.length > 1;
  return {
    message: el('div', {}, el('div', { textContent: message }), ...guessed.map((i) => guessRow(i, many))),
    speech: error ? '' : [...lines, ...guessed.map((i) => guessLine(i, many))].join('\n'),
    keepOpen: true,
    error,
  };
}

// F37 탭 찾기·정리. 한 줄: 제목과 사이트(정리면 마지막으로 본 때)
function tabRow(t, onclick, idle = false) {
  const host = (() => {
    try {
      return new URL(t.url).hostname;
    } catch {
      return t.url;
    }
  })();
  const label = el('span', { textContent: t.title || t.url });
  const hint = el('span', { className: 'hint', textContent: ` · ${idle && t.lastAccessed ? idleLabel(t.lastAccessed) : host}` });
  return el('li', {}, onclick ? el('button', { type: 'button', title: t.url, onclick }, label, hint) : el('span', { title: t.url }, label, hint));
}

async function tab(text, signal, args) {
  const { action, query, minutes } = readTabArgs(text, args);
  if (action === 'find') {
    if (!query) return { message: '찾을 탭의 이름을 함께 말해 주세요. 예: 유튜브 탭 찾아줘', error: true };
    const found = await findTabs(query);
    signal.throwIfAborted();
    if (!found.length) return { message: `'${query}' 탭을 찾지 못했어요.` };
    if (found.length === 1) {
      await goToTab(found[0]);
      return { message: `탭으로 이동했어요.\n${found[0].title || found[0].url}` };
    }
    const heading = `'${query}' 탭 ${found.length}개. 누르면 그 탭으로 가요.`;
    const rows = found.map((t) => tabRow(t, () => goToTab(t).catch((e) => showResponse(`그 탭으로 가지 못했어요. 이미 닫혔을 수 있어요. (${e.message})`, { error: true }))));
    return { message: el('div', {}, el('div', { textContent: heading }), el('ul', { className: 'evidence' }, ...rows)), speech: heading, keepOpen: true };
  }

  // F46 "이 탭 닫아줘"는 지금 탭(새 탭 HUD는 직전 탭, 고정·소리 나는 탭이면 닫지 않음), "유튜브 탭 닫아줘"는 제목·주소가 맞는 탭 모두. 닫은 뒤 [되돌리기]
  if (action === 'close') {
    const close = readClose(text) ?? (query ? { query, host: '' } : { target: 'active' });
    const { tabs, why } = await tabsToClose(close, await viewedTab());
    signal.throwIfAborted();
    if (!tabs.length) return { message: why, error: true };
    const closed = await closeChosen(tabs);
    const undo = async () => {
      const count = await restoreTabs(closed.map((t) => t.url));
      showResponse(count ? `탭 ${count}개를 다시 열었어요.` : '다시 열 탭을 찾지 못했어요. 최근 닫은 탭 목록에서 열어 주세요.', { error: !count });
    };
    const lines = closed.slice(0, 10).map((t) => `- ${t.title}`);
    return {
      message: [`탭 ${closed.length}개를 닫았어요.`, ...lines].join('\n'),
      speech: `탭 ${closed.length}개를 닫았어요.`,
      keepOpen: true,
      action: { actionLabel: '되돌리기', doneLabel: '되돌렸어요', onClick: undo },
    };
  }

  const current = await viewedTab();
  const list = action === 'dedupe' ? await duplicateTabs(current) : await idleTabs(minutes, current);
  signal.throwIfAborted();
  const what = action === 'dedupe' ? '같은 주소로 겹친 탭' : `${minutesLabel(minutes)} 넘게 안 본 탭`;
  if (!list.length) return { message: `${what}이 없어요. 고정한 탭·소리 나는 탭·지금 탭은 빼고 봤어요.` };
  const heading = `${what} ${list.length}개를 닫을까요? 고정한 탭·소리 나는 탭·지금 탭은 빼고 골랐어요.`;
  const closeAll = async () => {
    const closed = await closeTabs(list, current);
    const undo = async () => {
      const count = await restoreTabs(closed);
      showResponse(count ? `탭 ${count}개를 다시 열었어요.` : '다시 열 탭을 찾지 못했어요. 최근 닫은 탭 목록에서 열어 주세요.', { error: !count });
    };
    showResponse(`탭 ${closed.length}개를 닫았어요.`, { actionLabel: '되돌리기', doneLabel: '되돌렸어요', onClick: undo });
  };
  return {
    message: el('div', {}, el('div', { textContent: heading }), el('ul', { className: 'evidence' }, ...list.map((t) => tabRow(t, null, action === 'idle')))),
    speech: heading,
    keepOpen: true,
    action: { actionLabel: '모두 닫기', doneLabel: '닫았어요', onClick: closeAll },
  };
}

// send 스킬: 지금 보는 탭의 링크를 폰으로("이 페이지 폰으로 보내줘"). AI는 라우터 1번뿐.
// 대상이 없으면("보내기", "방금 거 보내줘") 10분 안의 마지막 결과 카드를 바로 보내고, 없으면 지금 페이지 링크를 보낼지 묻는다.
async function send(text, signal, args) {
  if (args?.what !== 'link') {
    const last = await lastResult();
    if (last) {
      await sendToPhone(last, { summary: true });
      return { message: `방금 결과를 폰으로 보냈어요.\n${last.split('\n')[0]}` };
    }
    return askLink(await viewedTab());
  }
  return sendLink(await viewedTab());
}

const NO_LINK = '이 페이지는 폰으로 보낼 수 없어요. chrome://·file:// 같은 주소는 폰에서 열 수 없어요.';

async function sendLink(tab) {
  if (!tab) return { message: NO_LINK, error: true };
  let shown = null;
  await sendPageLink({ title: tab.title ?? '', url: tab.url }, (card) => (shown = card));
  if (shown?.failed) return { message: shown.lines.join('\n'), error: true };
  return { message: ['폰으로 보냈어요.', tab.title, tab.url].filter(Boolean).join('\n') };
}

// 보낼 결과가 없을 때: "지금 페이지 링크를 보낼까요?" [보내기][닫기]
function askLink(tab) {
  if (!tab) return { message: `10분 안에 본 결과가 없어요. ${NO_LINK}`, error: true };
  const go = el('button', { type: 'button', textContent: '보내기' });
  const box = el(
    'div',
    {},
    el('div', { textContent: '보낼 결과가 없어요. 지금 페이지 링크를 보낼까요?' }),
    el('div', { className: 'hint', textContent: tab.title || tab.url }),
    el('div', { className: 'ask-phone' }, go, el('button', { type: 'button', textContent: '닫기', onclick: hideResponse })),
  );
  go.addEventListener('click', async () => {
    go.disabled = true;
    const { message, error } = await sendLink(tab);
    showResponse(message, { error });
  });
  return { message: box, keepOpen: true };
}

// F35: 다른 탭은 조용하고 지금 탭만 소리 나면 [음소거] 버튼으로 지금 탭을 끌지 묻는다.
async function mute(text, signal, args) {
  const { lines, offer } = await muteTabs(readMute(text, args), await viewedTab());
  if (!offer) return { message: lines.join('\n') };
  const box = el('div', { textContent: lines.join('\n') });
  const button = el('button', {
    type: 'button',
    className: 'search-more',
    textContent: '음소거',
    onclick: async () => {
      button.disabled = true;
      const done = await muteTabs({ target: 'current', on: true }, await chrome.tabs.get(offer.id).catch(() => null));
      box.textContent = done.lines.join('\n');
      button.remove();
    },
  });
  return { message: el('div', {}, box, button), speech: lines.join('\n'), keepOpen: true };
}

// 실시간 정보가 필요한 질문이면 답 아래에 같은 문장으로 검색하는 버튼을 둔다.
// doc은 사용자가 저장 버튼을 눌렀을 때 Vault에 남길 내용이다.
async function ask(text, signal) {
  const { answer, search } = await answerQuestion(text, signal);
  const doc = { type: 'ask', title: text, summary: answer, body: `## 질문\n${text}\n\n## 답변\n${answer}` };
  if (!search) return { message: answer, doc };
  const button = el('button', {
    type: 'button',
    className: 'search-more',
    textContent: 'GOOGLE에서 검색',
    onclick: () => searchWeb(text),
  });
  return { message: el('div', {}, el('div', { textContent: answer }), button), speech: answer, doc };
}

// F33 위키백과 요약으로 답한다. 문서를 찾지 못하면 ask로 넘긴다.
async function wiki(text, signal, args) {
  const found = await askWiki(text, signal, args);
  if (!found) return ask(text, signal);
  const answer = found.lines.join('\n');
  return { message: el('div', {}, el('div', { textContent: answer }), wikiSource(found)), speech: answer };
}

// 위키백과 출처 줄: 'CC BY-SA · 문서 링크'
function wikiSource({ url, title }, { pinned = false } = {}) {
  const link = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: title });
  return el('div', { className: `answer-source hint${pinned ? ' pinned-source' : ''}` }, `${WIKI_NOTICE} · `, link);
}

// AI 이용을 막은 사이트면 이유를, 아니면 ''을 돌려준다.
async function banReason(url) {
  const res = await chrome.runtime.sendMessage({ type: 'aiBanReason', url });
  if (!res?.ok) throw new Error('AI 이용 금지 여부를 확인하지 못함');
  return res.data;
}

// F36 지금 보이는 화면("방금 찍은 거"면 찍어 둔 스샷)을 스캔한다.
// 1단계: 페이지에 상품 정보가 있으면 AI 없이 가격 비교 카드. 2단계: 없으면 그림과 화면 글자로 Gemini 1회.
// again: [다시 스캔]으로 같은 그림을 캐시 없이 다시 본다.
// 미니 HUD SUMMARY 칸에 놓은 이미지를 스캔한다. shot: { data, mimeType, url, title } (tabId가 없어 페이지 상품 정보는 보지 않고, 해시가 없어 캐시하지 않는다)
export const scanDropped = (shot, signal) => scan('이 이미지가 무엇인지 알려 줘', signal, {}, shot);

async function scan(text, signal, args, again = null) {
  const shot = again ?? (await getShot(text));
  if (!shot) return { message: '먼저 스샷을 찍어 주세요. 미니 HUD에 "스샷"이라고 하면 찍히고, 10분 안에 스캔할 수 있어요.', error: true };
  const reason = await banReason(shot.url); // 막은 사이트면 페이지 글자도 읽지 않는다
  if (reason) return { message: `AI 이용을 막은 사이트에서 찍은 캡처라 스캔하지 않아요. (${reason})`, error: true };
  const screen = await readPage(shot);
  signal.throwIfAborted();
  if (screen?.product?.name) return scanProduct(screen, signal);

  // 같은 화면을 전에 스캔했으면 AI를 부르지 않는다.
  const cached = again ? null : await findScan(shot.hash, shot.url);
  const found = cached?.result ?? (await scanImage(text, shot, signal, screen?.text ?? ''));
  signal.throwIfAborted();
  if (!cached) await saveScan(shot.hash, shot.url, found);
  const label = TYPE_LABELS[found.type];
  const shown = found.name || found.nameEn;
  const both = found.name && found.nameEn && found.name !== found.nameEn ? `${found.name} (${found.nameEn})` : shown;
  const head = found.unknown ? '누구인지 알 수 없어요.' : shown ? `${label}: ${both}` : `${label} · 이름을 알 수 없어요.`;
  const lines = [head, ...(!found.unknown && shown && !found.sure ? ['확실하지 않아요.'] : []), found.summary].filter(Boolean);
  const view = el('div', {}, el('div', { textContent: lines.join('\n') }), scanSource(cached ? '이미지 분석 · 이전 스캔 결과' : '이미지 분석'));
  if (cached) view.append(rescanButton(text, shot));
  const result = { title: `스캔: ${shown || label}`, message: view, speech: lines.join('\n') };

  if (found.type === 'product' && shown) {
    const card = await queryCard(shown, found.category);
    signal.throwIfAborted();
    await showCardHere(card);
    view.append(el('div', { className: 'answer-source hint', textContent: '가격 비교 카드를 띄웠어요.' }));
    return { ...result, links: () => shopLinks(card), action: { actionLabel: '카드 다시 보기', onClick: () => showCardHere(card) } };
  }
  if (found.unknown || !shown) return result;
  const page = await scanWiki(found.name, found.nameEn, signal);
  signal.throwIfAborted();
  const summary = page ? wikiSentences(page.extract) : '';
  // 출처 줄은 글이 길어 스크롤돼도 카드 아래에 붙어 있다. 읽기(TTS)는 speech의 설명만 읽는다.
  if (summary) view.append(el('div', { className: 'answer-source', textContent: `위키백과: ${summary}` }), wikiSource(page, { pinned: true }));
  return summary ? { ...result, phoneBody: `${result.speech}\n\n위키백과: ${summary}` } : result;
}

const scanSource = (from) => el('div', { className: 'answer-source hint', textContent: `출처: ${from}` });

// 저장 결과를 보여 줄 때: 같은 그림을 AI로 다시 보고 결과를 바꿔 저장한다.
function rescanButton(text, shot) {
  return el('button', {
    type: 'button',
    className: 'search-more',
    textContent: '다시 스캔',
    onclick: async () => {
      const stop = new AbortController();
      showResponse('다시 스캔하고 있어요…', { loading: true, onClose: () => stop.abort() });
      try {
        const { message, speech, error, action } = await scan(text, stop.signal, {}, shot);
        if (!stop.signal.aborted) showResponse(message, { speech, error, ...action });
      } catch (e) {
        if (!stop.signal.aborted) showResponse(e.message, { error: true });
      }
    },
  });
}

// 1단계: 페이지의 상품 정보(JSON-LD Product, og:type, itemprop)로 AI 없이 F30 가격 비교 카드를 띄운다.
async function scanProduct({ product, tab }, signal) {
  const read = await readTab(tab.id).catch(() => null); // 가격·분류·단위 가격은 가격 비교와 같은 방법으로 읽는다
  const page = {
    url: tab.url,
    model: '',
    categories: [],
    member: 0,
    unit: null,
    ...read,
    name: product.name, // JSON-LD → itemprop name → og:title 순
    brand: product.brand || read?.brand || '',
    // 분류는 JSON-LD category → 경로(breadcrumb) 글자 순
    categories: [...product.categories, ...(read?.categories ?? [])],
    // 가격은 JSON-LD offers.price → meta → itemprop → 제목 근처 '원'
    price: product.price || read?.price || 0,
    currency: /^[A-Za-z]{3}$/.test(product.currency) ? product.currency.toUpperCase() : (read?.currency ?? 'KRW'),
  };
  const query = cleanQuery(page.name, page.brand);
  const card = await pageCard(page, { incognito: tab.incognito, signal, noAi: true, query });
  signal.throwIfAborted();
  await showCardHere(card);
  const lines = [`상품: ${query}`, page.brand ? `브랜드: ${page.brand}` : '', `카테고리: ${card.select.value}`, ...card.lines.filter((l) => !l.startsWith('검색어:'))].filter(Boolean);
  const view = el(
    'div',
    {},
    el('div', { textContent: lines.join('\n') }),
    el('div', { className: 'answer-source hint', textContent: `원래 제목: ${page.name}` }),
    el('div', { className: 'answer-source hint', textContent: '가격 비교 카드를 띄웠어요.' }),
    scanSource('페이지 정보'),
  );
  return {
    title: `스캔: ${query}`,
    message: view,
    speech: lines.join('\n'),
    links: () => shopLinks(card),
    action: { actionLabel: '카드 다시 보기', onClick: () => showCardHere(card) },
  };
}

// F33 내 기록으로 답한다. 근거를 누르면 문서·메모는 카드로, 단어·세션은 저장 목록 팝업으로 연다.
async function recallMine(text, signal, args) {
  const { answer, items, note } = await recall(text, signal, args, banReason);
  const view = el('div', {}, el('div', { textContent: answer }));
  const open = (item) => {
    if (item.doc) return showResponse(docView(item.doc), { actionLabel: '답으로 돌아가기', onClick: () => showResponse(view, { speech: answer }) });
    hideResponse();
    return openList({ kind: item.kind === 'word' ? 'words' : 'sessions', text: item.title });
  };
  const rows = items.map((item) => el('li', {}, el('button', { type: 'button', textContent: itemLabel(item), onclick: () => open(item) })));
  if (rows.length) view.append(el('div', { className: 'answer-source hint', textContent: '근거' }), el('ul', { className: 'evidence' }, ...rows));
  if (note) view.append(el('div', { className: 'answer-source hint', textContent: note }));
  return { message: view, speech: answer };
}

// 즐겨찾기면 바로 열고, 아니면 처음 한 번 주소를 보여 주고 확인받는다.
// 라우터 없이 바로 열 수 있는 사이트+검색어 문장인지(search.js)
export async function canSearchSite(text) {
  const asked = splitSiteSearch(text);
  if (!asked?.query) return false;
  const [shortcuts, settings] = await Promise.all([get('shortcuts'), get('settings')]);
  return Boolean(siteSearch(asked, { shops: getShops(settings), sites: shortcuts }));
}

// F46 "유튜브에서 쫀득 검색해줘" → 그 사이트의 검색 결과. 내장 목록·F30 쇼핑몰·즐겨찾기면 AI 없이 바로 연다(search.js가 라우터 없이 부른다).
async function openSearch(asked, signal) {
  const [shortcuts, settings] = await Promise.all([get('shortcuts'), get('settings')]);
  const found = siteSearch(asked, { shops: getShops(settings), sites: shortcuts });
  if (!found) return null;
  signal.throwIfAborted();
  return { message: await openSite(found.label ? found.label.replace(/을$/, '') : found.title, found.url) };
}

async function open(text, signal) {
  const asked = splitSiteSearch(text);
  if (asked?.query) {
    const done = await openSearch(asked, signal);
    if (done) return done;
  }
  const shortcuts = await get('shortcuts');
  const names = shortcuts.map((s) => `- ${s.name}`).join('\n') || '(없음)';
  const data = await runSkill('open', text, { signal, json: true, context: `## 즐겨찾기\n${names}` });
  signal.throwIfAborted(); // 그사이 카드를 닫았으면 열지 않는다
  // 검색어(query): 내장 목록 밖 사이트면 AI가 찾은 공식 주소로 구글 site: 검색. 문장을 통째로 검색어로 쓰지 않는다.
  const query = typeof data?.query === 'string' && text.includes(data.query.trim()) && !/(?:검색|찾아|틀어|열어)/.test(data.query) ? data.query.trim() : '';
  if (query) {
    const done = await openSearch({ site: data?.shortcut || data?.name || '', query }, signal);
    if (done) return done;
    const home = normalizeUrl(typeof data?.url === 'string' ? data.url : '');
    if (home) return { message: await openSite(`${data.name || new URL(home).hostname}에서 '${query}' 검색`, siteColonSearch(home, query)) };
  }

  const key = (value) => (typeof value === 'string' ? value.toLowerCase().replace(/\s+/g, '') : '');
  const shortcut = shortcuts.find((s) => key(s.name) === key(data?.shortcut));
  const guess = typeof data?.url === 'string' ? data.url : '';
  const url = normalizeUrl(shortcut ? shortcut.url : guess); // http(s)만 통과한다
  if (!url) {
    const message = guess
      ? 'http나 https로 시작하는 주소만 열 수 있어요.'
      : '어느 사이트인지 찾지 못했어요. 주소를 함께 적어 주세요. 예: example.com 열어 줘';
    return { message, error: true };
  }

  const name = shortcut?.name ?? new URL(url).hostname;
  if (shortcut || (await isTrusted(url))) {
    signal.throwIfAborted();
    return { message: await openSite(name, url) };
  }
  const confirm = async () => {
    await trust(url);
    showResponse(await openSite(name, url));
  };
  return {
    message: `즐겨찾기에 없는 사이트예요. 이 주소를 열까요?\n${url}\n열면 이 사이트는 다음부터 묻지 않아요.`,
    action: { actionLabel: '열기', onClick: confirm },
  };
}

// 저장한 문서를 찾는다. 하나면 바로 펼치고, 여러 개면 목록을 보여 준다. 단어와 메모는 저장 목록 팝업으로 연다.
async function vault(text, signal) {
  const { type, docs, words, conditions, filter } = await searchVault(text, signal);
  if (words || type === 'memo') return { list: { kind: words ? 'words' : 'memo', ...filter } };
  const action = { actionLabel: '전체 목록', onClick: showVault };
  if (!docs.length) return { message: `찾는 문서가 없어요. (${conditions})`, action };
  if (docs.length === 1) return { message: docView(docs[0]), action };
  return { message: listView(docs, `${conditions} · ${docs.length}개`), action };
}

const weather = async (text, signal) => ({ message: await tellWeather(text, signal) });

// 구독한 RSS의 새 소식. 맨 위에 정리, 아래에 원문 링크를 둔다.
async function feed(text, signal) {
  const news = await tellFeed(text, signal);
  const { title, items, lines, notes } = news;
  if (!items.length) return { message: feedReply(news) };
  const rows = items.map((i) =>
    el(
      'li',
      {},
      el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer', textContent: i.title }),
      el('div', { className: 'hint', textContent: i.meta }),
    ),
  );
  const message = el(
    'article',
    { className: 'news' },
    el('strong', { textContent: title }),
    ...lines.map((textContent) => el('p', { textContent })),
    el('ol', {}, ...rows),
    ...notes.map((textContent) => el('p', { className: 'hint', textContent })),
  );
  return { title, message, speech: (lines.length ? lines : items.map((i) => i.title)).join('\n'), doc: feedDoc(news) };
}

// 알림 목록: 한 줄에 시각·내용·[취소]. 취소하거나 알림이 울리면 바로 다시 그린다.
let drawReminders = null; // 마지막으로 연 목록을 다시 그리는 함수

function reminderRow(r) {
  const cancel = el('button', {
    type: 'button',
    textContent: '취소',
    'aria-label': `${r.title} 알림 취소`,
    onclick: async () => {
      cancel.disabled = true;
      try {
        await cancelReminders([r.id]);
        await drawReminders();
      } catch (e) {
        console.error(e);
        cancel.disabled = false;
        cancel.textContent = '실패 · 다시 시도';
      }
    },
  });
  return el('li', {}, el('span', { className: 'hint', textContent: whenLabel(r) }), el('span', { className: 'title', textContent: r.title }), cancel);
}

function reminderList(heading, reminders) {
  const top = el('div', { textContent: heading });
  const rows = el('ul', { className: 'reminders' }, ...reminders.map(reminderRow));
  if (!drawReminders) onChange('reminders', () => drawReminders());
  drawReminders = async () => {
    const now = await listReminders();
    top.textContent = now.length ? `예약된 알림 ${now.length}개` : NO_REMINDERS;
    rows.replaceChildren(...now.map(reminderRow));
  };
  return el('div', {}, top, rows);
}

async function remind(text, signal) {
  const result = await runRemind(text, signal);
  const { lines, list, error = false } = result;
  if (!list) return { message: remindReply(result), error };
  return { title: '알림 목록', message: reminderList(lines[0], list), speech: remindReply(result), error, keepOpen: true };
}

// F30 가격 비교 카드를 띄운다. 상품 이름을 말하지 않았으면 지금 보는 탭의 상품으로 한다.
async function price(text, signal, args) {
  const tab = await viewedTab();
  const query = readQuery(text, args);
  if (!query && !tab) {
    return { message: '상품 이름을 함께 적거나, 상품 페이지를 보다가 다시 말해 주세요. 예: 에어팟 프로 가격 비교해줘', error: true };
  }
  let card;
  if (query) {
    // 지금 탭이 말한 상품의 페이지면 그 가격과 지난 기록도 보여 준다.
    const page = tab && (await readTab(tab.id).catch(() => null));
    const match = page?.price && isSameProduct(query, page);
    card = match ? await pageCard(page, { incognito: tab.incognito, hint: args?.category, signal }) : await queryCard(query, args?.category);
  } else card = await tabCard(tab, { signal });
  signal.throwIfAborted(); // 그사이 카드를 닫았다
  await showCardHere(card);
  return {
    title: `가격 비교: ${card.heading}`,
    message: ['가격 비교 카드를 띄웠어요.', card.heading, ...card.lines].join('\n'),
    speech: '가격 비교 카드를 띄웠어요.',
    phoneBody: [card.heading, ...card.lines].join('\n'),
    links: () => shopLinks(card),
    action: { actionLabel: '카드 다시 보기', onClick: () => showCardHere(card) },
  };
}

// 하루 리듬 스킬의 결과를 화면으로 옮긴다.
const routine = (name) => async (text, signal) => {
  const { view, ...result } = await ROUTINES[name](text, signal);
  if (!view) return result;
  const message = view();
  message.append(phoneButton(result.reply));
  return { ...result, message };
};

// "오늘 할일 추가해줘 우유 사기": 라우터 없이 PRIORITY FEED에 넣는다(시간이 없으면 할 일). Workers 연동 중이면 D1로 동기화된다.
async function todo(text) {
  const item = readTodo(text);
  if (!item) return { message: '넣을 일을 함께 말해 주세요. 예: 오늘 할일 추가해줘 우유 사기', error: true };
  const id = await addItem(item);
  return { message: id ? todoReply(item) : `'${item.title}'은(는) 이미 넣어 둔 일이에요.` };
}

// "지금 보고 있는 페이지 요약해줘": 지금 탭(새 탭 HUD면 직전에 본 웹페이지 탭) 본문을 summarize 스킬로 3줄+키워드.
// 폰 명령(js/pc-run.js summary)과 같은 결과. AI 이용을 막은 사이트는 하지 않는다.
function pageBody(max) {
  const root = document.querySelector('article') ?? document.querySelector('main') ?? document.body;
  return (root?.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

async function summary(text, signal) {
  const tab = await viewedTab();
  if (!tab || !/^(https?|file):/i.test(tab.url ?? '')) return { message: '요약할 웹페이지 탭이 없어요. 웹페이지를 보다가 다시 말해 주세요.', error: true };
  const reason = await banReason(tab.url);
  if (reason) return { message: `AI 이용을 막은 사이트라 요약하지 않았어요. (${reason})`, error: true };
  const [{ result: body } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: pageBody, args: [15000] }).catch(() => []);
  if (!body || body.length < 50) return { message: '이 페이지에서 요약할 글을 찾지 못했어요.', error: true };
  const data = await runSkill('summarize', body, { json: true, signal });
  signal.throwIfAborted();
  const lines = (Array.isArray(data?.lines) ? data.lines : []).filter((l) => typeof l === 'string' && l.trim()).slice(0, 3);
  if (!lines.length) return { message: '요약을 만들지 못했어요. 다시 시도해 주세요.', error: true };
  const keywords = (Array.isArray(data?.keywords) ? data.keywords : []).filter((k) => typeof k === 'string').slice(0, 3);
  const message = [`요약: ${tab.title || tab.url}`, ...lines.map((l) => `- ${l.trim()}`), keywords.length ? `키워드: ${keywords.join(', ')}` : ''].filter(Boolean).join('\n');
  return { message, speech: lines.join(' ') };
}

const ACTIONS = {
  todo,
  summary,
  ask,
  wiki,
  recall: recallMine,
  schedule,
  open,
  vault,
  weather,
  feed,
  remind,
  fx: tellFx,
  session,
  price,
  memo: (text, signal, args) => runMemo(text, args),
  mute, // F35
  tab, // F37
  send, // 지금 탭 링크를 폰으로
  calc: makeCalc, // F39 숫자+연산·단위면 search.js가 라우터 없이 바로 부른다(AI 0회)
  qr: makeQr, // F38 "QR"·"큐알"이 들어가면 search.js가 라우터 없이 바로 부른다(AI 0회)
  scan, // F36 "스캔"이 들어가면 search.js가 라우터 없이 바로 부른다
  brief: routine('brief'),
  plan: routine('plan'),
  close: routine('close'),
  weekly: routine('weekly'),
  // 브라우저 명령(js/browser-cmd.js)
  history,
  reopen,
  download,
  read,
  split,
  group,
  quota, // "AI 한도 얼마나 남았어"는 search.js가 라우터 없이 바로 부른다(AI 0회)
  daily: (text) => runDailyHud(text), // 일상 명령(js/daily.js). search.js가 라우터 없이 바로 부른다(AI 0회)
};

// 정해진 스킬을 실행한다. 어떤 스킬인지 onSkill로 알린다.
// args는 라우터가 문장에서 읽은 값.
export function runAction(skill, text, signal, onSkill, args) {
  onSkill(skill);
  return ACTIONS[skill](text, signal, args);
}

// 자유 입력: 라우터로 스킬을 고른 뒤 실행한다.
export async function runCommand(text, signal, onSkill) {
  let choice;
  try {
    choice = await pickSkill(text, signal);
  } catch (e) {
    // 인터넷이 끊겨도 환율과 날씨는 저장해 둔 값으로 알린다.
    if (signal.aborted || e.kind !== 'retry') throw e;
    if (readFx(text)) choice = { skill: 'fx' };
    else if (e.offline && /날씨|기온|몇 도|우산/.test(text) && (await get('weather'))) choice = { skill: 'weather' };
    else throw e;
  }
  return runAction(choice.skill, text, signal, onSkill, choice.args);
}
