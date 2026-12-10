// F19 미니 HUD: 페이지 위에 떠 있는 창(content/float.js의 iframe)과 사이드 패널이 함께 쓴다. 새 탭의 모듈을 그대로 쓰고, 같은 저장소로 서로 맞춘다.
import { initHud } from './js/hud.js';
import { initVoiceStatus } from './js/voice-status.js';
import { initResponse } from './js/response.js';
import { initSearch } from './js/search.js';
import { initSchedule } from './js/schedule.js';
import { initVaultFeed } from './js/vault-feed.js';
import { initAlerts, initMailCard } from './js/mail-view.js';
import { initKeyHelp } from './js/key-help.js';
import { initSendPhone } from './js/send-phone-ui.js';
import { initPanelSessions } from './js/panel-sessions.js';
import { initRecentClosed } from './js/recent-closed.js';
import { initFold } from './js/panel-fold.js';
import { initPanelSummary, summarizePage, takeDrop } from './js/panel-summary.js';

const RECONNECT_MS = 200;
const isFloat = window !== window.top; // 떠 있는 창인지. 아니면 사이드 패널

// 열려 있음을 서비스 워커에 알린다. 서비스 워커가 잠들면 연결이 끊기므로 다시 잇는다.
function connect(name) {
  if (!chrome.runtime?.id) return; // 확장프로그램을 새로고침했다
  const port = chrome.runtime.connect({ name });
  port.onMessage.addListener(async ({ id, page, drop, close }) => {
    if (close) return closePanel();
    if (drop) {
      console.debug('[VISOR drop]', '5 iframe received', [], { textLength: drop.text.length, selectionLength: drop.selection.length, isLink: drop.isLink, image: Boolean(drop.image) });
      return takeDrop(drop);
    }
    const accepted = await summarizePage(page);
    try {
      port.postMessage({ id, accepted });
    } catch {
      // 그사이 연결이 끊겼다. 결과는 이미 패널에 있다
    }
  });
  port.onDisconnect.addListener(() => setTimeout(connect, RECONNECT_MS, name));
}

function closePanel() {
  if (isFloat) chrome.runtime.sendMessage({ type: 'floatClose' });
  else window.close();
}

// 떠 있는 창: 제목 줄 버튼([알림]·✕)이 차지하는 오른쪽 너비를 페이지에 알려, 창 이동 손잡이가 버튼을 덮지 않게 한다.
function reportGrip() {
  const header = document.querySelector('body > header');
  const buttons = [...header.children].filter((n) => n.localName !== 'h1');
  const send = () => {
    const left = Math.min(...buttons.map((n) => n.getBoundingClientRect().left));
    if (Number.isFinite(left)) chrome.runtime.sendMessage({ type: 'floatGrip', right: Math.ceil(window.innerWidth - left) + 8 }).catch(() => {});
  };
  new ResizeObserver(send).observe(header);
  send();
}

// Esc: AI 응답이나 확인 창, 알림함이 떠 있으면 그것만 닫는다.
function closeByEsc(e) {
  if (e.key !== 'Escape' || e.isComposing) return;
  if (document.querySelector('dialog[open], #response:not([hidden]), #list-popup:not([hidden]), .alert-inbox:not([hidden])')) return;
  if (e.target.closest?.('.session-rename, #session-form, .group-pick')) return; // 이름 쓰기나 고르기만 그만둔다
  closePanel();
}

// 다른 웹페이지가 몰래 넣은 iframe이면 아무것도 켜지 않는다. 화면은 css/sidepanel.css가 숨겨 둔다.
async function unlock() {
  const res = await chrome.runtime.sendMessage({ type: 'floatHello', token: location.hash.slice(1) }).catch(() => null);
  if (!res?.ok) return false;
  history.replaceState(null, '', location.pathname);
  document.documentElement.classList.toggle('back', res.data.back); // 페이지를 옮겨 다시 뜬 창
  document.documentElement.classList.remove('locked');
  if (!res.data.back) document.querySelector('#search-input').focus();
  window.addEventListener('keydown', closeByEsc, true);
  return true;
}

// 한 부분이 실패해도 나머지는 계속 띄운다
// 앞 단계의 비동기 작업은 기다리지 않는다(원래 순서·속도 그대로). 실패는 콘솔에만 남긴다.
function step(name, run) {
  const fail = (e) => console.error(`[VISOR] ${name} 초기화 실패:`, e);
  try {
    const result = run();
    return result instanceof Promise ? result.catch(fail) : result;
  } catch (e) {
    fail(e);
  }
}

async function init() {
  if (isFloat && !(await unlock())) return;
  step('close', () => document.querySelector('#panel-close').addEventListener('click', closePanel));
  step('alerts', () => initAlerts(document.querySelector('#panel-close'))); // [알림] 알림함
  if (isFloat) step('grip', reportGrip); // [알림] 버튼이 생긴 뒤에 잰다
  step('keyHelp', () => initKeyHelp({ mini: true })); // ? 단축키 안내
  step('hud', () => initHud());
  step('voiceStatus', () => initVoiceStatus());
  step('response', () => initResponse());
  step('search', () => initSearch({ aiOnly: true }));
  step('schedule', () => initSchedule({ hidePast: true }));
  step('vaultFeed', () => initVaultFeed({ recent: 3 }));
  step('todayFold', () => initFold(document.querySelector('#today-toggle'), 'todayOpen'));
  step('sendPhone', () => initSendPhone(document.querySelector('section.vault'), { one: true })); // 큰 [폰으로 보내기] 하나: 지금 페이지 링크·파일 고르기·파일 놓기
  step('sessions', () => initPanelSessions());
  step('closed', () => initRecentClosed(document.querySelector('#closed-list'))); // SESSIONS와 나눈 칸
  step('closedFold', () => initFold(document.querySelector('#closed-toggle'), 'closedOpen'));
  await step('summary', async () => initPanelSummary(isFloat ? (await chrome.tabs.getCurrent()).id : null));
  if (isFloat) return connect('float');
  step('mailCard', () => initMailCard()); // 떠 있는 창에서는 알림 카드가 페이지에 뜬다
  connect(`panel:${(await chrome.windows.getCurrent()).id}`);
}

init();
