// F15 ① 글 선택 → V 버튼 → 요약 팝업 → TTS → 저장 선택.
// Gemini 호출과 저장은 서비스 워커(background.js)가 한다.
{
  const MIN_TEXT = 50;
  const MAX_TEXT = 15000;
  const GAP = 12; // 화면 가장자리 여백

  let host = null;
  let button = null;
  let popup = null;
  let selected = ''; // V 버튼을 누르면 요약할 글
  let job = 0; // 닫거나 다시 선택하면 올라가, 늦게 온 결과를 버린다
  let busy = false;

  // ── 서비스 워커와 통신 ──

  async function send(type, data = {}) {
    try {
      return await chrome.runtime.sendMessage({ type, ...data });
    } catch {
      return { ok: false, kind: 'retry', message: '확장프로그램에 연결하지 못했어요. 페이지를 새로고침하고 다시 시도하세요.' };
    }
  }

  // ── 음성 출력 ──

  const tts = {
    playing: null, // 읽는 중인 문장들 (참조를 놓으면 크롬이 중간에 끊는다)

    // 크롬은 목소리 목록을 늦게 채우므로 잠깐 기다린다.
    async voice() {
      const find = () => {
        const korean = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('ko'));
        return korean.find((v) => v.localService) ?? korean[0];
      };
      if (speechSynthesis.getVoices().length) return find();
      await new Promise((resolve) => {
        speechSynthesis.addEventListener('voiceschanged', resolve, { once: true });
        setTimeout(resolve, 1500);
      });
      return find();
    },

    // 긴 글이 중간에 끊기지 않게 한 문장씩 나눠 읽는다.
    play(lines, voice, onEnd) {
      tts.stop();
      const queue = lines.map((line) => {
        const u = new SpeechSynthesisUtterance(line);
        u.lang = 'ko-KR';
        u.voice = voice;
        return u;
      });
      const finish = () => {
        if (tts.playing !== queue) return;
        tts.playing = null;
        onEnd();
      };
      queue.at(-1).onend = finish;
      for (const u of queue) u.onerror = finish;
      tts.playing = queue;
      speechSynthesis.cancel();
      for (const u of queue) speechSynthesis.speak(u);
    },

    stop() {
      if (!tts.playing) return; // 페이지가 직접 내는 소리는 건드리지 않는다
      tts.playing = null;
      speechSynthesis.cancel();
    },
  };

  // ── 화면 ──

  function node(tag, className, text = '') {
    const n = document.createElement(tag);
    n.className = className;
    n.textContent = text;
    return n;
  }

  // 페이지가 대신 누르지 못하게 사용자의 진짜 클릭만 받는다.
  function action(label, onClick) {
    const b = node('button', '', label);
    b.type = 'button';
    b.addEventListener('click', (e) => e.isTrusted && onClick(b));
    return b;
  }

  function mount(css) {
    if (!host) {
      host = document.createElement('visor-summary');
      host.style.cssText = 'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important;';
      const root = host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];

      button = action('V', run);
      button.className = 'v';
      button.title = 'VISOR로 요약';
      button.setAttribute('aria-label', 'VISOR로 요약');
      button.addEventListener('mousedown', (e) => e.preventDefault()); // 선택이 풀리지 않게
      popup = node('div', 'popup');
      popup.setAttribute('role', 'dialog');
      popup.setAttribute('aria-label', 'VISOR 요약');
      button.hidden = true;
      popup.hidden = true;
      root.append(button, popup);
    }
    if (!host.isConnected) document.documentElement.append(host);
  }

  // 화면 밖으로 나가지 않게 놓는다.
  function place(target, x, y) {
    target.hidden = false;
    const { width, height } = target.getBoundingClientRect();
    target.style.left = `${Math.max(GAP, Math.min(x, document.documentElement.clientWidth - width - GAP))}px`;
    target.style.top = `${Math.max(GAP, Math.min(y, window.innerHeight - height - GAP))}px`;
  }

  function showPopup(nodes, buttons, error = false) {
    const { left, top } = button.getBoundingClientRect();
    const keep = !popup.hidden && button.hidden; // 다시 시도: 팝업 자리 그대로
    const at = keep ? popup.getBoundingClientRect() : { left, top };
    const actions = node('div', 'actions');
    actions.append(...buttons);
    popup.classList.toggle('error', error);
    popup.replaceChildren(node('div', 'head', 'VISOR 요약'), ...nodes, actions);
    place(popup, at.left, at.top);
    popup.scrollTop = 0;
    button.hidden = true;
  }

  function close() {
    job++;
    busy = false;
    tts.stop();
    button.hidden = true;
    button.disabled = false;
    popup.hidden = true;
  }

  function showError({ kind, message }) {
    const buttons = [];
    if (kind === 'retry') buttons.push(action('다시 시도', run));
    if (kind === 'key') buttons.push(action('설정 열기', () => send('openOptions')));
    showPopup([node('p', '', message)], [...buttons, action('닫기', close)], true);
  }

  async function showSummary({ lines, keywords }) {
    const list = document.createElement('ol');
    list.append(...lines.map((line) => node('li', '', line)));
    const hint = node('p', 'hint');
    hint.hidden = true;

    const id = job;
    let voice = null;
    const toggle = action('■ 정지', () => (tts.playing ? stop() : play()));
    toggle.hidden = true;
    const play = () => {
      tts.play(lines, voice, () => (toggle.textContent = '▶ 읽기'));
      toggle.textContent = '■ 정지';
    };
    const stop = () => {
      tts.stop();
      toggle.textContent = '▶ 읽기';
    };

    const doc = { title: document.title || location.hostname, url: location.href, lines, keywords };
    const save = action('Vault에 저장', async (b) => {
      b.disabled = true;
      const res = await send('saveSummary', doc);
      b.textContent = res?.ok ? '저장됨' : '저장 실패 · 다시 시도';
      b.disabled = Boolean(res?.ok);
    });

    showPopup(
      [list, node('p', 'keywords', keywords.map((k) => `#${k}`).join('  ')), node('p', 'hint', `출처: ${location.hostname}`), hint],
      [toggle, save, action('닫기', close)],
    );

    voice = await tts.voice();
    if (id !== job) return; // 기다리는 동안 닫혔다
    if (voice) {
      toggle.hidden = false;
      play();
    } else {
      hint.textContent = '한국어 음성이 없어 읽지 못해요. Windows 설정에서 한국어 음성을 추가하세요.';
      hint.hidden = false;
    }
  }

  async function run() {
    if (busy) return;
    busy = true;
    const id = ++job;
    tts.stop();
    button.disabled = true;
    for (const b of popup.querySelectorAll('button')) b.disabled = true;
    const res = await send('summarize', { text: selected });
    if (id !== job) return;
    busy = false;
    button.disabled = false;
    if (res?.ok) showSummary(res.data);
    else showError(res ?? { kind: 'retry', message: '요약하지 못했어요. 다시 시도하세요.' });
  }

  // ── 글 선택 ──

  // 입력 중인 칸에서는 V 버튼을 띄우지 않는다.
  function isEditing(selection) {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (active?.matches('input, textarea, select') || active?.isContentEditable) return true;
    const at = selection.anchorNode;
    const parent = at instanceof Element ? at : at?.parentElement;
    return Boolean(parent?.isContentEditable || parent?.closest('input, textarea'));
  }

  const isOurs = (e) => host && e.composedPath().includes(host);

  function siteHosts() {
    const parents = [...(location.ancestorOrigins ?? [])].map((o) => o.replace(/^\w+:\/\//, '').replace(/:\d+$/, ''));
    return [location.hostname, ...parents].filter(Boolean);
  }

  function readSelection() {
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? '';
    return text.length >= MIN_TEXT && !isEditing(selection) ? text.slice(0, MAX_TEXT) : '';
  }

  document.addEventListener(
    'mouseup',
    (e) => {
      if (e.button !== 0 || busy || isOurs(e) || !chrome.runtime?.id) return;
      // 클릭으로 선택이 풀리는 것은 mouseup 뒤에 반영된다.
      setTimeout(async () => {
        const text = readSelection();
        if (!text) return;
        const res = await send('prepare', { hosts: siteHosts() });
        if (!res?.ok || !res.data.show || busy || readSelection() !== text) return;
        mount(res.data.css);
        selected = text;
        place(button, e.clientX + 8, e.clientY + 8);
      });
    },
    true,
  );

  document.addEventListener('mousedown', (e) => button && !busy && !isOurs(e) && (button.hidden = true), true);
  document.addEventListener('scroll', () => button && !busy && (button.hidden = true), { capture: true, passive: true });
  window.addEventListener('keydown', (e) => e.key === 'Escape' && button && close(), true);
  window.addEventListener('pagehide', () => tts.stop());
}
