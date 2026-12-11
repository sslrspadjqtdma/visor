// F14 음성(서비스 워커): 서비스 워커는 소리를 낼 수 없어, 보이지 않는 페이지(offscreen.html)를 열어 읽게 한다.
import { get } from './storage.js';

const lock = (job) => navigator.locks.request('visor:offscreen', job);

async function openOffscreen() {
  if ((await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['AUDIO_PLAYBACK', 'BLOBS'],
    justification: '요약과 AI 응답, 리마인더, 새 메일을 음성으로 읽고, 폰에서 부른 QR 코드를 그립니다.',
  });
}

// offscreen은 저장소를 읽지 못하므로 속도·높낮이·발음 사전을 함께 보낸다.
async function speechSettings() {
  const { speechRate, speechPitch, speechWords } = await get('settings');
  return { rate: speechRate, pitch: speechPitch, words: speechWords };
}

const ask = (message) => chrome.runtime.sendMessage(message);

let turn = 0; // 새로 읽거나 멈추면 올라가, 차례를 기다리던 읽기를 버린다

export const SPEECH_HANDLERS = {
  // 시작하면 true, 시작하기 전에 멈췄으면 false
  ttsPlay({ id, key, text, voiceName }, sender) {
    const mine = ++turn;
    const ownPage = sender.url?.startsWith(chrome.runtime.getURL(''));
    // 웹페이지의 팝업에는 상태를 따로 보내야 해서 frameId도 적어 둔다.
    const owner = sender.tab && { tabId: sender.tab.id, ...(!ownPage && { frameId: sender.frameId }) };
    return lock(async () => {
      if (mine !== turn) return false;
      await openOffscreen();
      const speech = await speechSettings();
      const started = await ask({ type: 'offscreen-play', id, key, text, voiceName, owner, speech });
      if (started?.error) throw new Error(started.error);
      return started;
    });
  },
  // id가 없으면 무엇을 읽든 멈춘다.
  async ttsStop({ id }) {
    if (!id) turn++;
    await ask({ type: 'offscreen-stop', id }).catch(() => {}); // 읽는 것이 없다
  },
  // 확장프로그램 화면은 offscreen이 보낸 상태를 바로 받는다. 웹페이지의 팝업에는 여기서 넘긴다.
  async ttsState(status) {
    const { owner, state } = status;
    if (owner?.frameId === undefined || state === 'word') return;
    await chrome.tabs.sendMessage(owner.tabId, status, { frameId: owner.frameId }).catch(() => {});
  },
  ttsIdle: () =>
    lock(async () => {
      if (!(await ask({ type: 'offscreen-now' }))) await chrome.offscreen.closeDocument();
    }).catch(() => {}),
};

// 그 탭에서 시작한 읽기를 멈춘다.
export const stopVoiceIn = (tabId) => ask({ type: 'offscreen-stop', tabId }).catch(() => {});

// 여러 개면 차례로 읽는다.
// localOnly면 PC에 설치된 목소리로만 읽고, 그런 목소리가 없으면 대신 plain을 읽는다.
export const speak = (text, voiceName, options = {}) =>
  lock(async () => {
    await openOffscreen();
    const error = await ask({ type: 'offscreen-speak', text, voiceName, speech: await speechSettings(), ...options });
    if (error) console.warn('음성:', error.error ?? error);
  });

// F46 폰→PC 명령 "QR": offscreen에서 그린 PNG data URL. 읽는 중이 아니면 다 그린 뒤 닫는다.
export const drawQrOffscreen = (text) =>
  lock(async () => {
    await openOffscreen();
    const res = await ask({ type: 'offscreen-qr', text });
    if (!(await ask({ type: 'offscreen-now' }).catch(() => null))) await chrome.offscreen.closeDocument().catch(() => {});
    if (!res?.png) throw Object.assign(new Error('주소가 너무 길어 QR로 만들 수 없어요.'), { kind: 'other' });
    return res.png;
  });
