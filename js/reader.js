// F14 결과 읽기: 응답 카드와 Vault 피드가 함께 쓴다. key는 지금 읽는 글의 이름(문서는 파일 이름).
import { get } from './storage.js';
import { el } from './utils.js';

const tts = globalThis.VisorVoice; // js/voice.js
const listeners = [];
let current = null;
let turn = 0; // 새로 읽거나 멈추면 올라가, 늦게 준비된 읽기를 버린다

function setCurrent(key) {
  current = key;
  for (const listener of listeners) listener();
}

export const isReading = (key) => current === key;

// 읽는 글이 바뀔 때마다 부른다.
export const onReading = (listener) => listeners.push(listener);

export const readLabel = (key) => (isReading(key) ? '■' : '▶');

export async function findVoice() {
  return tts.find((await get('settings')).voiceName);
}

// 출처를 뺀다. 나머지 정리(마크다운·URL·숫자 읽기)는 소리 내기 직전에 한다(js/speech-text.js).
export function toSpeech(text) {
  return text.replace(/^## 출처\n[^\n]*$/m, '').trim();
}

// onEnd(오류 이름)는 끝까지 읽었거나 실패했을 때만 부른다. 중간에 멈추면 부르지 않는다.
// english면 영어 목소리로 읽는다.
export async function startReading(key, text, onEnd = () => {}, { english = false } = {}) {
  stopReading();
  const id = turn;
  setCurrent(key);
  let voice = await findVoice();
  if (english) voice = tts.english() ?? voice;
  if (id !== turn) return;
  if (!voice || !text) return setCurrent(null);
  tts.play(text, voice, onEnd, key);
}

export function stopReading() {
  turn++;
  tts.stop();
  setCurrent(null);
}

// 단어의 ▶ 발음 버튼. 읽는 글이 바뀌면 data-key를 보고 ▶/■를 바꾼다.
export function wordButton(word) {
  const key = `word:${word}`;
  const button = el('button', {
    type: 'button',
    className: 'icon-button read',
    textContent: readLabel(key),
    title: '발음 듣기',
    'aria-label': `${word} 발음 듣기`,
    onclick: () => (isReading(key) ? stopReading() : startReading(key, word, () => {}, { english: /[a-z]/i.test(word) })),
  });
  button.dataset.key = key;
  return button;
}

// 다 읽었거나, 다른 화면에서 읽기 시작했거나 멈췄다.
tts.watch(({ state, key }) => {
  const next = ['end', 'error', 'stop'].includes(state) ? null : key || null;
  if (next !== current) setCurrent(next);
});
