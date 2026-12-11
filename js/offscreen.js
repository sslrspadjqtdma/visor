// F14 소리를 내는 곳: 보이지 않는 페이지라, 읽기를 시작한 화면이 닫히거나 다른 페이지로 옮겨도 끊기지 않는다.
// 무엇을 읽을지는 서비스 워커(js/speech.js)가 알려 주고, 읽는 상태는 모든 화면(js/voice.js)에 알린다.
const SPEAK_MS = 25000; // 리마인더: 소리가 끝났다는 신호가 안 와도 이만큼만 기다린다
const SILENT_MS = 4000; // 이 안에 소리가 시작되지 않으면 알린다
const IDLE_MS = 10000; // 이만큼 조용하면 이 페이지를 닫아 달라고 한다
const PAUSE_MS = 250; // 문장 사이에 쉬는 시간
const VOICE_ERRORS = ['network', 'synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'language-unavailable'];

let playing = null; // 읽는 중인 작업 { info, onDone, status, utterance }. utterance 참조를 놓으면 크롬이 중간에 끊는다
let turn = 0; // 새로 읽거나 멈추면 올라가, 늦게 준비된 읽기를 버린다
let silentTimer;
let idleTimer;

const tell = (message) => chrome.runtime.sendMessage(message).catch(() => {});

// state: 'wait'(준비) | 'sound'(소리 남) | 'silent'(시작 안 됨) | 'word'(낱말) | 'error' | 'end'(다 읽음) | 'stop'(멈춤)
function report(job, state, detail = {}) {
  const status = { type: 'ttsState', ...job.info, state, ...detail };
  if (state !== 'word') {
    clearTimeout(silentTimer);
    if (state === 'wait') silentTimer = setTimeout(report, SILENT_MS, job, 'silent');
    job.status = status;
  }
  tell(status);
}

function finish(state, error = '') {
  const job = playing;
  playing = null;
  report(job, state, { error });
  job.onDone(error);
  clearTimeout(idleTimer);
  idleTimer = setTimeout(tell, IDLE_MS, { type: 'ttsIdle' });
}

function stop() {
  turn++;
  if (!playing) return;
  finish('stop');
  speechSynthesis.cancel();
}

// 한 조각이 끝나면 다음 조각을 읽는다. 다 읽거나 실패하거나 멈추면 onDone(오류 이름)을 부른다.
// info { id, key, owner: 읽어 달라고 한 탭 }는 상태에 그대로 붙인다.
// speech: 설정에서 고른 { rate, pitch, words }
function play(text, voice, info, { rate = 1.05, pitch = 1, words = [] } = {}, onDone = () => {}) {
  stop();
  clearTimeout(idleTimer);
  const chunks = VisorVoice.split(VisorSpeechText.prepare(text, { korean: voice.lang.toLowerCase().startsWith('ko'), words }), rate);
  const job = { info, onDone };
  playing = job;
  let current = voice;

  function speak(i) {
    if (i >= chunks.length) return finish('end');
    const { text: chunk, last } = chunks[i];
    const u = new SpeechSynthesisUtterance(chunk);
    u.rate = rate;
    u.pitch = pitch;
    u.lang = current?.lang || 'ko-KR';
    u.voice = current;
    u.onstart = () => {
      if (playing === job) report(job, 'sound', { voice: u.voice?.name ?? '기본 목소리', index: i + 1, total: chunks.length, text: chunk });
    };
    u.onboundary = () => playing === job && report(job, 'word');
    u.onend = () => {
      if (playing !== job) return;
      if (!last || i + 1 >= chunks.length) speak(i + 1);
      else setTimeout(() => playing === job && speak(i + 1), PAUSE_MS);
    };
    u.onerror = ({ error }) => {
      if (playing !== job) return; // 우리가 멈췄다
      // 인터넷이 끊기는 등 Google 목소리가 실패하면 PC 목소리로 이어 읽는다.
      const local = !current.localService && VOICE_ERRORS.includes(error) && VisorVoice.list().find((v) => v.localService);
      if (!local) return finish('error', error);
      current = local;
      speak(i);
    };
    job.utterance = u;
    speechSynthesis.speak(u);
  }

  speechSynthesis.cancel();
  report(job, 'wait');
  speak(0);
}

const COMMANDS = {
  // 시작하면 true, 그사이 멈췄으면 false
  async 'offscreen-play'({ text, voiceName, id, key, owner, speech }) {
    const mine = ++turn;
    const korean = await VisorVoice.find(voiceName);
    const voice = speechSynthesis.getVoices().find((v) => v.name === voiceName) ?? korean; // 영어 목소리일 수 있다
    if (mine !== turn) return false;
    if (!voice) throw new Error('목소리 없음');
    play(text, voice, { id, key, owner }, speech);
    return true;
  },
  // id나 tabId를 주면 그 읽기, 그 탭에서 시작한 읽기일 때만 멈춘다.
  async 'offscreen-stop'({ id, tabId }) {
    if (id && playing?.info.id !== id) return;
    if (tabId && playing?.info.owner?.tabId !== tabId) return;
    stop();
  },
  'offscreen-now': async () => playing?.status ?? null,
  // F22 리마인더 음성: 다 읽으면 오류 이름(없으면 '')을 돌려준다.
  'offscreen-speak': ({ text, plain, voiceName, localOnly, speech }) =>
    new Promise((reply) => {
      const timer = setTimeout(reply, SPEAK_MS, '시간 초과');
      const done = (error = '') => {
        clearTimeout(timer);
        reply(error);
      };
      VisorVoice.find(voiceName).then((voice) => {
        const local = voice?.localService ? voice : VisorVoice.list().find((v) => v.localService);
        const info = { id: crypto.randomUUID(), key: '' };
        if (localOnly && local) play(text, local, info, speech, done);
        else if (voice) play(localOnly ? plain : text, voice, info, speech, done);
        else done('한국어 목소리 없음');
      });
    }),
};

// F46 폰→PC 명령 "QR": 서비스 워커는 캔버스·lib/qrcode.js를 못 쓰므로 여기서 그린다(js/qr.js와 같은 모양). → PNG data URL
const QR_CELL = 6;
const QR_MARGIN = 4;
COMMANDS['offscreen-qr'] = async ({ text }) => {
  const { qrcode } = globalThis;
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + QR_MARGIN * 2) * QR_CELL;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + QR_MARGIN) * QR_CELL, (r + QR_MARGIN) * QR_CELL, QR_CELL, QR_CELL);
    }
  }
  return { png: canvas.toDataURL('image/png') };
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const command = COMMANDS[message.type];
  if (!command) return false;
  command(message).then(reply, (e) => reply({ error: e.message }));
  return true; // 답을 나중에 보낸다
});
