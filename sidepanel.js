// F19 사이드 패널 미니 HUD: 새 탭의 모듈을 그대로 쓰고, 같은 저장소로 서로 맞춘다.
import { initHud } from './js/hud.js';
import { initVoiceStatus } from './js/voice-status.js';
import { initResponse } from './js/response.js';
import { initSearch } from './js/search.js';
import { initSchedule } from './js/schedule.js';
import { initVaultFeed } from './js/vault-feed.js';
import { initMailCard } from './js/mail-view.js';
import { initPanelSummary, summarizePage } from './js/panel-summary.js';

const RECONNECT_MS = 200;

// 패널이 열려 있음을 서비스 워커에 알린다. 서비스 워커가 잠들면 연결이 끊기므로 다시 잇는다.
function connect(windowId) {
  if (!chrome.runtime?.id) return; // 확장프로그램을 새로고침했다
  const port = chrome.runtime.connect({ name: `panel:${windowId}` });
  port.onMessage.addListener(async ({ id, page }) => {
    const accepted = await summarizePage(page);
    try {
      port.postMessage({ id, accepted });
    } catch {
      // 그사이 연결이 끊겼다. 결과는 이미 패널에 있다
    }
  });
  port.onDisconnect.addListener(() => setTimeout(connect, RECONNECT_MS, windowId));
}

document.querySelector('#panel-close').addEventListener('click', () => window.close());

initHud();
initVoiceStatus();
initResponse();
initSearch({ aiOnly: true });
initSchedule({ todayOnly: true });
initVaultFeed({ recent: 3 });
initPanelSummary();
initMailCard();

chrome.windows.getCurrent().then(({ id }) => connect(id));
