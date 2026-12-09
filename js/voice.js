// F14 음성 출력(TTS): 목소리 고르기, 읽기 시작·정지, 읽는 상태. 소리는 보이지 않는 페이지(js/offscreen.js)가 낸다.
// 콘텐츠 스크립트에서도 쓰므로 모듈이 아닌 일반 스크립트다.
globalThis.VisorVoice = (() => {
  const PREFERRED = 'Google 한국의';
  const MAX_CHUNK = 80; // 크롬은 Google 목소리를 15초쯤에서 끊으므로 그보다 짧게 나눈다
  const WAIT_MS = 1000;
  const ENDED = ['end', 'error', 'stop'];
  const isOwnPage = location.protocol === 'chrome-extension:';
  const isFloat = isOwnPage && window !== window.top; // 떠 있는 창(F19)

  let now = null; // 지금 읽는 것의 상태 { id, key, state, … }. 확장프로그램 화면은 다른 화면에서 시작한 것도 안다
  let mine = null; // 이 화면에서 시작한 읽기 { id, onEnd }
  let pending = false; // 읽어 달라고 했지만 아직 상태를 받지 못했다
  let waited = false;
  let onState = () => {}; // 읽기 상태: 'start' | 'word' | 'end'

  // 실제로 소리가 나는지 알린다. status.state의 종류는 js/offscreen.js에 있다.
  const watchers = [];
  function report(status) {
    for (const watcher of watchers) watcher(status);
  }

  const ERROR_TEXT = {
    'not-allowed': '크롬이 자동 재생을 막았어요. ▶ 읽기를 눌러 주세요.',
    interrupted: '다른 음성이 시작돼 멈췄어요.',
    canceled: '다른 음성이 시작돼 멈췄어요.',
    'audio-busy': '다른 프로그램이 소리 장치를 쓰고 있어요.',
    'audio-hardware': '소리 장치를 찾지 못했어요. 스피커나 이어폰을 확인하세요.',
    disconnected: '확장프로그램에 연결하지 못했어요. 페이지를 새로고침하세요.',
    network: '인터넷 연결이 끊겨 읽지 못했어요.',
  };

  function describe({ state, voice, index, total, text, error }) {
    if (state === 'wait') return '음성 준비 중…';
    if (state === 'sound') return `음성 나오는 중 ${index}/${total} · ${voice} · ${text}`;
    if (state === 'silent') return '소리가 시작되지 않았어요. 인터넷 연결과 설정의 목소리를 확인하세요.';
    if (state === 'error') return ERROR_TEXT[error] ?? `소리를 내지 못했어요. (${error})`;
    return state === 'end' ? '다 읽었어요. 안 들렸다면 PC 볼륨을 확인하세요.' : '';
  }

  // 자연스러운 목소리(이름에 Online·Natural이 들어간 것)
  const isNatural = (v) => /online|natural/i.test(v.name);

  const list = () => speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('ko'));

  // 고른 목소리 → Google 한국의 → PC에 설치된 목소리 → 아무 한국어 목소리
  function choose(name) {
    const voices = list();
    return (
      voices.find((v) => v.name === name) ??
      voices.find((v) => v.name === PREFERRED) ??
      voices.find((v) => v.localService) ??
      voices[0]
    );
  }

  // 크롬은 목소리 목록을 늦게 채우므로, 원하는 목소리가 없으면 한 번만 잠깐 기다린다.
  async function find(name = '') {
    const wanted = name || PREFERRED;
    const ready = () => list().some((v) => v.name === wanted);
    if (!ready() && !waited) {
      await new Promise((resolve) => {
        const check = () => ready() && done();
        const timer = setTimeout(done, WAIT_MS);
        function done() {
          clearTimeout(timer);
          speechSynthesis.removeEventListener('voiceschanged', check);
          resolve();
        }
        speechSynthesis.addEventListener('voiceschanged', check);
      });
      waited = true;
    }
    return choose(name);
  }

  // 영어 번역을 읽을 목소리 (F23). 없으면 undefined.
  function english() {
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));
    return voices.find((v) => v.name === 'Google US English') ?? voices.find((v) => v.localService) ?? voices[0];
  }

  // 문장으로 나누고, 그래도 긴 문장은 쉼표나 띄어쓰기에서 자른다. 느리게 읽을수록 더 짧게 자른다.
  // [{ text, last: 문장의 끝인지 }]
  function split(text, rate = 1) {
    const max = Math.floor(MAX_CHUNK * Math.min(1, rate));
    const chunks = [];
    for (const { segment } of new Intl.Segmenter('ko', { granularity: 'sentence' }).segment(text)) {
      let rest = segment.trim();
      while (rest.length > max) {
        const head = rest.slice(0, max);
        const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('、'));
        let cut = comma >= max / 2 ? comma + 1 : head.lastIndexOf(' ');
        if (cut <= 0) cut = max;
        chunks.push({ text: rest.slice(0, cut).trim(), last: false });
        rest = rest.slice(cut).trim();
      }
      if (/[\p{L}\p{N}]/u.test(rest)) chunks.push({ text: rest, last: true });
    }
    return chunks;
  }

  // ── 소리 내는 페이지와 통신 ──

  async function send(type, data) {
    try {
      return await chrome.runtime.sendMessage({ type, ...data });
    } catch {
      return null; // 받는 곳이 없거나 확장프로그램을 새로고침했다
    }
  }

  function receive(status) {
    const { id, state, error } = status;
    if (id !== now?.id) {
      if (pending || !['wait', 'sound'].includes(state)) return; // 이미 끝낸 읽기의 늦은 소식
      now = status;
      onState('start');
    }
    pending = false;
    if (state === 'word') return onState('word');
    now = ENDED.includes(state) ? null : status;
    report(status);
    if (!now) onState('end');
    if (id !== mine?.id || !ENDED.includes(state)) return;
    const { onEnd } = mine;
    mine = null;
    if (state !== 'stop') onEnd(error);
  }

  // 다 읽거나 실패하면 onEnd(오류 이름)를 부른다. 멈추면 부르지 않는다. key는 읽는 글의 이름.
  async function play(text, voice, onEnd, key = '') {
    end();
    const id = `${Date.now()}-${Math.random()}`;
    mine = { id, onEnd };
    now = { id, key, state: 'wait' };
    pending = true;
    onState('start');
    report(now);
    const res = await send('ttsPlay', { id, key, text, voiceName: voice.name });
    if (now?.id !== id) return;
    if (!res?.ok) receive({ id, key, state: 'error', error: res ? 'voice-unavailable' : 'disconnected' });
    else if (!res.data) receive({ id, key, state: 'stop' }); // 시작하기 전에 다른 화면이 멈췄다
  }

  // 읽는 중이었으면 멈춘 것으로 바꾼다.
  function end() {
    if (!now) return false;
    receive({ ...now, state: 'stop' });
    return true;
  }

  // 확장프로그램 화면에서는 어디서 시작한 읽기든 멈춘다.
  function stop() {
    if (end()) send('ttsStop');
  }

  chrome.runtime?.onMessage?.addListener((message) => {
    if (message.type === 'ttsState') receive(message);
  });
  // 다른 화면이나 옮기기 전 페이지에서 시작해 아직 읽고 있으면 이어받는다.
  if (isOwnPage) send('offscreen-now').then((status) => status?.id && receive(status));

  // 화면을 떠나면 여기서 시작한 읽기를 멈춘다. 떠 있는 창은 페이지를 옮겨도 다시 뜨므로 이어 읽는다.
  window.addEventListener('pagehide', () => mine && !isFloat && send('ttsStop', { id: mine.id }));

  return {
    PREFERRED,
    list,
    isNatural,
    find,
    english,
    split,
    play,
    stop,
    describe,
    watch(watcher) {
      watchers.push(watcher);
      if (now) watcher(now);
    },
    set onState(callback) {
      onState = callback;
      if (now) callback('start');
    },
    get playing() {
      return Boolean(now);
    },
  };
})();
