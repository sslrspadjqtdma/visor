// 새 탭 초기화와 F6 HUD 코어(시계·날짜).
import { initVoiceStatus } from './voice-status.js';
import { initResponse } from './response.js';
import { initSearch, runRoutine } from './search.js';
import { initSchedule } from './schedule.js';
import { initRhythm } from './rhythm.js';
import { initShortcuts } from './shortcuts.js';
import { initVault } from './vault-view.js';
import { initVaultFeed } from './vault-feed.js';
import { initDeck } from './deck.js';
import { initLinkDrop } from './link-drop.js';
import { initHud } from './hud.js';
import { initAlerts, initMailCard, showCardHere } from './mail-view.js';
import { initKeyHelp } from './key-help.js';
import { showWhatsNew } from './whats-new.js';
import { initCardFlip } from './card-flip.js';
import { initInboxFace } from './inbox-face.js';
import { initGuide } from './guide.js';
import { initVitals } from './vitals.js';
import { el } from './utils.js';
import { initSendPhone } from './send-phone-ui.js';
import { initGoogleBar } from './google-bar.js';

const timeZone = 'Asia/Seoul';

const clock = document.querySelector('#clock');
const dateLabel = document.querySelector('#date');
const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full', timeZone });

function tickClock() {
  const now = new Date();
  const chars = [...now.toLocaleTimeString('en-GB', { timeZone })];
  clock.replaceChildren(...chars.map((c) => el('span', { className: c === ':' ? 'colon' : '', textContent: c })));
  dateLabel.textContent = dateFormat.format(now);
}

tickClock();
setInterval(tickClock, 1000);
document.querySelector('#settings-button').addEventListener('click', () => chrome.runtime.openOptionsPage());

document.querySelector('#core-button').addEventListener('click', () => runRoutine('brief'));

initHud();
initVoiceStatus();
initVitals();
initResponse();
initSearch();
initSchedule();
initRhythm();
initShortcuts();
initVault();
initVaultFeed();
initSendPhone(document.querySelector('section.vault')); // PC→폰 보내기
initDeck();
initLinkDrop();
initMailCard();
// SYSTEM VITALS 다이얼 둘레의 버튼 6개(새 탭만). [알림] 알림함은 그 자리의 버튼과 목록을 쓴다
initGoogleBar(initAlerts(null, { button: document.querySelector('#alert-button'), panel: document.querySelector('#alert-panel') }));
initKeyHelp(); // ? 단축키 안내
showWhatsNew((card) => showCardHere(card)).catch((e) => console.warn('새로 생긴 것:', e.message)); // 버전이 바뀐 뒤 첫 새 탭
initCardFlip();
initInboxFace(); // HUD 아래 INBOX 페이지: 폰과 주고받은 것
initGuide();
