// F14 결과 읽기: 응답 카드와 Vault 피드가 함께 쓴다. key는 지금 읽는 글의 이름(문서는 파일 이름).
import { get } from './storage.js';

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

// 소리 내어 읽을 글만 남긴다: 출처, 주소, 마크다운 기호를 뺀다.
export function toSpeech(text) {
  return text
    .replace(/^## 출처\n[^\n]*$/m, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*- /gm, '')
    .replace(/[#*_`>]/g, '')
    .trim();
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

// 다 읽었거나, 다른 화면에서 읽기 시작했거나 멈췄다.
tts.watch(({ state, key }) => {
  const next = ['end', 'error', 'stop'].includes(state) ? null : key || null;
  if (next !== current) setCurrent(next);
});
