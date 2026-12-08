// F14 음성 출력(TTS): 목소리 고르기, 문장 단위로 읽기.
// 콘텐츠 스크립트에서도 쓰므로 모듈이 아닌 일반 스크립트다.
globalThis.VisorVoice = (() => {
  const PREFERRED = 'Google 한국의';
  const MAX_CHUNK = 80; // 크롬은 Google 목소리를 15초쯤에서 끊으므로 그보다 짧게 나눈다
  const WAIT_MS = 1000;
  const SILENT_MS = 4000; // 이 안에 소리가 시작되지 않으면 알린다
  const VOICE_ERRORS = ['network', 'synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'language-unavailable'];

  let playing = null; // 읽는 중인 작업. utterance 참조를 놓으면 크롬이 중간에 끊는다
  let waited = false;
  let onState = () => {}; // 읽기 상태: 'start' | 'word' | 'end'

  // 실제로 소리가 나는지. state: 'wait'(준비) | 'sound'(소리 남) | 'silent'(시작 안 됨) | 'error' | 'end'(다 읽음) | 'stop'(멈춤)
  const watchers = [];
  let silentTimer;
  function report(state, detail = {}) {
    clearTimeout(silentTimer);
    if (state === 'wait') silentTimer = setTimeout(report, SILENT_MS, 'silent');
    for (const watcher of watchers) watcher({ state, ...detail });
  }

  const ERROR_TEXT = {
    'not-allowed': '크롬이 자동 재생을 막았어요. ▶ 읽기를 눌러 주세요.',
    interrupted: '다른 음성이 시작돼 멈췄어요.',
    canceled: '다른 음성이 시작돼 멈췄어요.',
    'audio-busy': '다른 프로그램이 소리 장치를 쓰고 있어요.',
    'audio-hardware': '소리 장치를 찾지 못했어요. 스피커나 이어폰을 확인하세요.',
    network: '인터넷 연결이 끊겨 읽지 못했어요.',
  };

  function describe({ state, voice, index, total, text, error }) {
    if (state === 'wait') return '음성 준비 중…';
    if (state === 'sound') return `음성 나오는 중 ${index}/${total} · ${voice} · ${text}`;
    if (state === 'silent') return '소리가 시작되지 않았어요. 인터넷 연결과 설정의 목소리를 확인하세요.';
    if (state === 'error') return ERROR_TEXT[error] ?? `소리를 내지 못했어요. (${error})`;
    return state === 'end' ? '다 읽었어요. 안 들렸다면 PC 볼륨을 확인하세요.' : '';
  }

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

  // 문장으로 나누고, 그래도 긴 문장은 쉼표나 띄어쓰기에서 자른다.
  function split(text) {
    const chunks = [];
    for (const { segment } of new Intl.Segmenter('ko', { granularity: 'sentence' }).segment(text)) {
      let rest = segment.trim();
      while (rest.length > MAX_CHUNK) {
        const head = rest.slice(0, MAX_CHUNK);
        const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('、'));
        let cut = comma >= MAX_CHUNK / 2 ? comma + 1 : head.lastIndexOf(' ');
        if (cut <= 0) cut = MAX_CHUNK;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) chunks.push(rest);
    }
    return chunks;
  }

  // 한 조각이 끝나면 다음 조각을 읽는다. 다 읽거나 실패하면 onEnd(오류 이름)를 부른다.
  function play(text, voice, onEnd) {
    stop();
    const chunks = split(text);
    const job = { utterance: null };
    playing = job;
    let current = voice;

    const finish = (error) => {
      playing = null;
      report(error ? 'error' : 'end', { error });
      onState('end');
      onEnd(error);
    };

    function speak(i) {
      if (i >= chunks.length) return finish();
      const u = new SpeechSynthesisUtterance(chunks[i]);
      u.lang = current?.lang || 'ko-KR';
      u.voice = current;
      u.onstart = () => {
        if (playing === job) report('sound', { voice: u.voice?.name ?? '기본 목소리', index: i + 1, total: chunks.length, text: chunks[i] });
      };
      u.onboundary = () => playing === job && onState('word');
      u.onend = () => playing === job && speak(i + 1);
      u.onerror = ({ error }) => {
        if (playing !== job) return; // 우리가 멈췄다
        // 인터넷이 끊기는 등 Google 목소리가 실패하면 PC 목소리로 이어 읽는다.
        const local = !current.localService && VOICE_ERRORS.includes(error) && list().find((v) => v.localService);
        if (!local) return finish(error);
        current = local;
        speak(i);
      };
      job.utterance = u;
      speechSynthesis.speak(u);
    }

    speechSynthesis.cancel();
    onState('start');
    report('wait');
    speak(0);
  }

  function stop() {
    if (!playing) return; // 페이지가 직접 내는 소리는 건드리지 않는다
    playing = null;
    report('stop');
    onState('end');
    speechSynthesis.cancel();
  }

  window.addEventListener('pagehide', stop);

  return {
    PREFERRED,
    list,
    find,
    english,
    split,
    play,
    stop,
    describe,
    watch: (watcher) => watchers.push(watcher),
    set onState(callback) {
      onState = callback;
    },
    get playing() {
      return Boolean(playing);
    },
  };
})();
