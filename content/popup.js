// F15 요약 팝업: 요약 요청 → 팝업 → TTS → 저장·폰으로 보내기 선택.
// 웹페이지의 V 버튼(select-summary.js)과 새 탭의 링크 드롭(js/link-drop.js)이 함께 쓴다.
// Gemini 호출과 저장은 서비스 워커(background.js)가 한다.
globalThis.VisorPopup = (() => {
  const GAP = 12; // 화면 가장자리 여백
  const tts = globalThis.VisorVoice; // js/voice.js

  let host = null;
  let root = null;
  let popup = null;
  let job = 0; // 닫거나 새로 요약하면 올라가, 늦게 온 결과를 버린다
  let busy = false;
  let onChange = () => {}; // 팝업이 뜨거나 닫힐 때 부른다
  let onState = () => {}; // 요약 상태: 'run' | 'done' | 'error' | 'cancel'

  // ── 서비스 워커와 통신 ──

  async function send(type, data = {}) {
    try {
      return await chrome.runtime.sendMessage({ type, ...data });
    } catch {
      return { ok: false, kind: 'retry', message: '확장프로그램에 연결하지 못했어요. 페이지를 새로고침하고 다시 시도하세요.' };
    }
  }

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
      root = host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];

      popup = node('div', 'popup');
      popup.setAttribute('role', 'dialog');
      popup.setAttribute('aria-label', 'VISOR 요약');
      popup.hidden = true;
      root.append(popup);
    }
    if (!host.isConnected) document.documentElement.append(host);
    return root;
  }

  // 화면 밖으로 나가지 않게 놓는다.
  function place(target, x, y) {
    target.hidden = false;
    const { width, height } = target.getBoundingClientRect();
    target.style.left = `${Math.max(GAP, Math.min(x, document.documentElement.clientWidth - width - GAP))}px`;
    target.style.top = `${Math.max(GAP, Math.min(y, window.innerHeight - height - GAP))}px`;
  }

  // at: { left, top }. left 대신 center를 주면 그 x좌표를 가운데로 놓는다.
  function show(at, nodes, buttons, error = false) {
    const actions = node('div', 'actions');
    actions.append(...buttons);
    popup.classList.toggle('error', error);
    popup.replaceChildren(node('div', 'head', 'VISOR 요약'), ...nodes, actions);
    popup.hidden = false; // 폭을 재려면 보여야 한다
    popup.classList.toggle('wide', at.center !== undefined);
    const left = at.center === undefined ? at.left : at.center - popup.offsetWidth / 2;
    place(popup, left, at.top);
    popup.scrollTop = 0;
    onChange();
  }

  function close() {
    job++;
    if (busy) onState('cancel');
    busy = false;
    tts.stop();
    popup.hidden = true;
    onChange();
  }

  function showLoading(at, message) {
    show(at, [node('p', 'hint', message)], [action('닫기', close)]);
  }

  function showError(at, { kind, message }, retry) {
    const buttons = [];
    if (kind === 'retry') buttons.push(action('다시 시도', retry));
    if (kind === 'key') buttons.push(action('설정 열기', () => send('openOptions')));
    show(at, [node('p', '', message)], [...buttons, action('닫기', close)], true);
  }

  async function showSummary(at, { title, url }, { lines, keywords }) {
    const list = document.createElement('ol');
    list.append(...lines.map((line) => node('li', '', line)));
    const hint = node('p', 'hint');
    hint.hidden = true;

    const id = job;
    let voice = null;
    const toggle = action('■ 정지', () => (tts.playing ? stop() : play()));
    toggle.hidden = true;
    const play = () => {
      tts.play(lines.join('\n'), voice, () => (toggle.textContent = '▶ 읽기'));
      toggle.textContent = '■ 정지';
    };
    const stop = () => {
      tts.stop();
      toggle.textContent = '▶ 읽기';
    };

    const { hostname } = new URL(url);
    const doc = { title: title || hostname, url, lines, keywords };
    const save = action('Vault에 저장', async (b) => {
      b.disabled = true;
      const res = await send('saveSummary', doc);
      b.textContent = res?.ok ? '저장됨' : '저장 실패 · 다시 시도';
      b.disabled = Boolean(res?.ok);
    });

    const phone = action('폰으로 보내기', async (b) => {
      b.disabled = true;
      b.textContent = '보내는 중…';
      const res = await send('sendSummary', doc);
      b.textContent = res?.ok ? '보냄' : '폰으로 보내기';
      b.disabled = Boolean(res?.ok);
      if (id !== job) return; // 기다리는 동안 닫혔다
      hint.textContent = res?.ok ? '' : (res?.message ?? '보내지 못했어요. 다시 시도하세요.');
      hint.hidden = !hint.textContent;
      const { left, top } = popup.getBoundingClientRect();
      place(popup, left, top); // 안내가 늘어나도 화면 안에 두기
    });

    show(
      at,
      [list, node('p', 'keywords', keywords.map((k) => `#${k}`).join('  ')), node('p', 'hint', `출처: ${hostname}`), hint],
      [toggle, save, phone, action('닫기', close)],
    );

    const setting = await send('getVoiceName');
    voice = await tts.find(setting?.data);
    if (id !== job) return; // 기다리는 동안 닫혔다
    if (voice) {
      toggle.hidden = false;
      play();
    } else {
      hint.textContent = '한국어 음성이 없어 읽지 못해요. Windows 설정에서 한국어 음성을 추가하세요.';
      hint.hidden = false;
    }
  }

  // read()가 돌려준 글 { text, title, url }을 요약해 at 자리에 보여 준다.
  // read()가 { kind, message } 오류를 던지면 그대로 안내한다.
  async function summarize(read, at) {
    if (busy) return;
    busy = true;
    const id = ++job;
    onState('run');
    tts.stop();
    for (const b of popup.querySelectorAll('button')) b.disabled = true;

    let page;
    let res;
    try {
      page = await read();
      if (id !== job) return; // 읽는 동안 닫혔으면 Gemini를 부르지 않는다
      res = await send('summarize', { text: page.text });
    } catch (e) {
      if (!e.kind) console.error(e);
      res = e.kind ? { ok: false, kind: e.kind, message: e.message } : null;
    }
    if (id !== job) return;
    busy = false;
    onState(res?.ok ? 'done' : 'error');
    if (res?.ok) showSummary(at, page, res.data);
    else {
      const error = res ?? { kind: 'retry', message: '요약하지 못했어요. 다시 시도하세요.' };
      showError(at, error, () => summarize(read, at));
    }
  }

  window.addEventListener('keydown', (e) => e.key === 'Escape' && host && close(), true);

  return {
    send,
    action,
    mount,
    place,
    close,
    showLoading,
    summarize,
    isOurs: (e) => Boolean(host) && e.composedPath().includes(host),
    get busy() {
      return busy;
    },
    set onChange(callback) {
      onChange = callback;
    },
    set onState(callback) {
      onState = callback;
    },
  };
})();
