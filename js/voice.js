// F14 음성 출력(TTS): 목소리 고르기, 문장 단위로 읽기.
// 콘텐츠 스크립트에서도 쓰므로 모듈이 아닌 일반 스크립트다.
globalThis.VisorVoice = (() => {
  const PREFERRED = 'Google 한국의';
  const MAX_CHUNK = 80; // 크롬은 Google 목소리를 15초쯤에서 끊으므로 그보다 짧게 나눈다
  const WAIT_MS = 1000;
  const VOICE_ERRORS = ['network', 'synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'language-unavailable'];

  let playing = null; // 읽는 중인 작업. utterance 참조를 놓으면 크롬이 중간에 끊는다
  let waited = false;
  let onState = () => {}; // 읽기 상태: 'start' | 'word' | 'end'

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
      onState('end');
      onEnd(error);
    };

    function speak(i) {
      if (i >= chunks.length) return finish();
      const u = new SpeechSynthesisUtterance(chunks[i]);
      u.lang = 'ko-KR';
      u.voice = current;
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
    speak(0);
  }

  function stop() {
    if (!playing) return; // 페이지가 직접 내는 소리는 건드리지 않는다
    playing = null;
    onState('end');
    speechSynthesis.cancel();
  }

  window.addEventListener('pagehide', stop);

  return {
    PREFERRED,
    list,
    find,
    split,
    play,
    stop,
    set onState(callback) {
      onState = callback;
    },
    get playing() {
      return Boolean(playing);
    },
  };
})();
