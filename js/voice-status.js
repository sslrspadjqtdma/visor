// F14 음성 상태 표시: 지금 소리를 내는 중인지, 왜 안 나오는지 화면에 보여 주고 멈춘다. (새 탭·사이드 패널·설정)
import { stopReading } from './reader.js';
import { el } from './utils.js';

const HIDE_MS = { end: 3000, error: 10000 }; // 이 시간이 지나면 숨긴다

export function initVoiceStatus() {
  const tts = globalThis.VisorVoice; // js/voice.js
  const text = el('span');
  const bars = el('span', { className: 'bars', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
  const stop = el('button', { type: 'button', textContent: '■ 정지', onclick: stopReading });
  const pill = el('div', { id: 'voice-pill', hidden: true }, bars, text, stop);
  document.body.append(pill);

  let timer;
  tts.watch((status) => {
    clearTimeout(timer);
    text.textContent = tts.describe(status);
    pill.dataset.state = status.state;
    stop.hidden = ['end', 'error'].includes(status.state);
    pill.hidden = status.state === 'stop';
    if (HIDE_MS[status.state]) timer = setTimeout(() => (pill.hidden = true), HIDE_MS[status.state]);
  });
}
