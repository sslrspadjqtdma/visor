// 새 탭 초기화와 시계.
import { initResponse } from './response.js';
import { initSearch } from './search.js';
import { initSchedule } from './schedule.js';
import { initShortcuts } from './shortcuts.js';
import { initVault } from './vault-view.js';

const clock = document.querySelector('#clock');
const dateLabel = document.querySelector('#date');
const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full' });

function tickClock() {
  const now = new Date();
  clock.textContent = now.toLocaleTimeString('en-GB');
  dateLabel.textContent = dateFormat.format(now);
}

tickClock();
setInterval(tickClock, 1000);
document.querySelector('#settings-button').addEventListener('click', () => chrome.runtime.openOptionsPage());

initResponse();
initSearch();
initSchedule();
initShortcuts();
initVault();
