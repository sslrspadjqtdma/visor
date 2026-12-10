// F15 요약·F23 번역 팝업: 요청 → 팝업 → TTS → 저장·폰으로 보내기 선택.
// 웹페이지의 V 버튼(select-summary.js)과 새 탭의 링크 드롭(js/link-drop.js)이 함께 쓴다.
// Gemini 호출과 저장은 서비스 워커(background.js)가 한다.
globalThis.VisorPopup = (() => {
  const GAP = 12; // 화면 가장자리 여백
  const tts = globalThis.VisorVoice; // js/voice.js

  const HEADS = { summarize: 'VISOR 요약', translate: 'VISOR 번역', word: 'VISOR 단어' };

  let mode = 'summarize'; // 'summarize' | 'translate' | 'word'
  let host = null;
  let root = null;
  let popup = null;
  let job = 0; // 닫거나 새로 요약하면 올라가, 늦게 온 결과를 버린다
  let busy = false;
  let onChange = () => {}; // 팝업이 뜨거나 닫힐 때 부른다
  let showSound = () => {}; // 음성 상태를 팝업에 적는다
  tts.watch((status) => showSound(status));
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

  // z-index로도 못 이기는 페이지의 전체 화면·대화상자보다 위(top layer)에 다시 올린다.
  function raise() {
    try {
      host.popover = 'manual';
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch {
      // 올리지 못해도 z-index로 보인다
    }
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
    raise();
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
    popup.setAttribute('aria-label', HEADS[mode]);
    popup.replaceChildren(node('div', 'head', HEADS[mode]), ...nodes, actions);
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

  // kind가 'confirm'이면 오류가 아니라 물어보는 것이다(긴 영상).
  function showError(at, { kind, message }, retry, first = []) {
    const buttons = [...first];
    if (kind === 'confirm') buttons.push(action('요약하기', retry));
    if (kind === 'retry') buttons.push(action('다시 시도', retry));
    if (kind === 'key') buttons.push(action('설정 열기', () => send('openOptions')));
    show(at, [node('p', '', message)], [...buttons, action('닫기', close)], kind !== 'confirm');
  }

  // 단어 한 줄: 단어·품사·뜻·[☆ 저장]
  function wordRow(word, url) {
    const row = node('div', 'word');
    const save = action('☆ 저장', async (b) => {
      b.disabled = true;
      const res = await send('saveWord', { word, url });
      b.textContent = res?.ok ? '★ 저장됨' : '다시 시도';
      b.disabled = Boolean(res?.ok);
    });
    save.setAttribute('aria-label', `${word.word} 단어장에 저장`);
    row.append(node('strong', '', word.word), node('span', 'hint pos', word.pos), node('span', 'meaning', word.meaning), save);
    return row;
  }

  // F29 고른 글을 AI 없이 출처와 함께 메모로 저장한다. getPage()는 { text, url }을 준다.
  function memoAction(getPage) {
    return action('메모', async (b) => {
      const { text, url } = getPage();
      b.disabled = true;
      const res = await send('saveMemo', { text, url });
      b.textContent = res?.ok ? '메모됨' : '다시 시도';
      b.disabled = Boolean(res?.ok);
    });
  }

  // F30 이 페이지의 가격과 쇼핑몰 검색 버튼을 카드로 띄운다. getText()는 고른 글로, 페이지에 가격이 없을 때만 쓴다.
  function priceAction(getText) {
    return action('가격 비교', async (b) => {
      b.disabled = true;
      const res = await send('priceCheck', { text: getText() });
      b.disabled = false;
      b.textContent = res?.ok ? '가격 비교' : '다시 시도';
      b.title = res?.ok ? '' : (res?.message ?? '');
    });
  }

  // 상품 페이지에서 글을 골랐으면 팝업의 첫 버튼
  const firstActions = (selected, text = '') => (selected && globalThis.VisorPrice?.isProduct() ? [priceAction(() => text)] : []);

  // F31 영상의 주요 장면. 시각을 누르면 그 지점부터 재생한다.
  function sceneList(scenes) {
    const list = node('ul', 'scenes');
    for (const { time, text, url } of scenes) {
      const link = node('a', '', time);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const row = node('li', '');
      row.append(link, ` ${text}`);
      list.append(row);
    }
    return list;
  }

  // 결과의 내용
  function contents({ lines, keywords, translation, words = [], cut, scenes = [] }, url) {
    const nodes = [];
    if (mode === 'summarize') {
      const list = document.createElement('ol');
      list.append(...lines.map((line) => node('li', '', line)));
      nodes.push(list, node('p', 'keywords', keywords.map((k) => `#${k}`).join('  ')));
    }
    if (scenes.length) nodes.push(sceneList(scenes));
    if (mode === 'translate') nodes.push(node('p', 'translation', translation));
    if (cut) nodes.push(node('p', 'hint', '글이 길어 앞부분만 번역했어요.'));
    if (words.length) nodes.push(...words.map((w) => wordRow(w, url)));
    return nodes;
  }

  // again(할 일): 같은 글로 요약 ↔ 번역. 없으면(고른 글이 아니면) 그 버튼과 [메모]를 두지 않는다.
  async function showResult(at, { text, title, url }, data, again) {
    const { hostname } = new URL(url);
    const source = node('p', 'hint', `출처: ${hostname}`);
    const memo = again ? [memoAction(() => ({ text, url }))] : [];
    const first = firstActions(again, text);
    if (mode === 'word') return show(at, [...contents(data, url), source], [...first, ...memo, action('닫기', close)]);

    const speech = mode === 'translate' ? data.translation : data.lines.join('\n');
    const hint = node('p', 'hint');
    hint.hidden = true;
    const sound = node('p', 'hint sound');
    sound.hidden = true;

    const id = job;
    showSound = (status) => {
      if (id !== job) return;
      if (status.state === 'stop') toggle.textContent = '▶ 읽기'; // 다른 화면에서 멈췄을 수 있다
      sound.textContent = tts.describe(status);
      sound.dataset.state = status.state;
      sound.hidden = !sound.textContent;
      const { left, top } = popup.getBoundingClientRect();
      place(popup, left, top); // 글이 늘어나도 화면 안에 두기
    };
    let voice = null;
    const toggle = action('■ 정지', () => (tts.playing ? stop() : play()));
    toggle.hidden = true;
    const play = () => {
      tts.play(speech, voice, () => (toggle.textContent = '▶ 읽기'));
      toggle.textContent = '■ 정지';
    };
    const stop = () => {
      tts.stop();
      toggle.textContent = '▶ 읽기';
    };

    const doc = { ...data, mode, title: title || hostname, url };
    send('rememberSummary', doc); // send 스킬 "방금 거 보내줘"가 보낼 마지막 결과
    const save = action('Vault에 저장', async (b) => {
      b.disabled = true;
      const res = await send('saveSummary', doc);
      b.textContent = res?.ok ? '저장됨' : '저장 실패 · 다시 시도';
      b.disabled = Boolean(res?.ok);
    });

    // 결과 아래 한 줄 "폰으로 보낼까요?" [보내기][닫기][다시 묻지 않기]. 다시 묻지 않기나 설정을 끄면 작은 [폰으로] 버튼만. 읽기는 speech만 읽는다.
    const phone = node('div', 'actions ask-phone');
    phone.hidden = true;
    const go = action('보내기', async (b) => {
      b.disabled = true;
      b.textContent = '보내는 중…';
      const res = await send('sendSummary', doc);
      if (id !== job) return; // 기다리는 동안 닫혔다
      if (res?.ok) phone.replaceChildren(node('span', 'hint', '폰으로 보냈어요'));
      else {
        b.textContent = '다시 보내기';
        b.disabled = false;
        hint.textContent = res?.message ?? '보내지 못했어요. 다시 시도하세요.';
        hint.hidden = false;
      }
      const { left, top } = popup.getBoundingClientRect();
      place(popup, left, top); // 안내가 늘어나도 화면 안에 두기
    });
    const iconOnly = () => {
      go.textContent = '폰으로';
      go.title = '폰(텔레그램)으로 보내기';
      go.setAttribute('aria-label', go.title);
      phone.classList.add('small');
      phone.replaceChildren(go);
    };
    const never = action('다시 묻지 않기', () => {
      iconOnly();
      send('neverAskSend'); // 설정 '결과를 폰으로 보낼지 묻기'를 끈다
    });
    send('getAskSend').then((res) => {
      if (id !== job) return;
      if (res?.data === false) iconOnly();
      else phone.replaceChildren(node('span', '', '폰으로 보낼까요?'), go, action('닫기', () => phone.remove()), never);
      phone.hidden = false;
    });

    const [next, label] = mode === 'translate' ? ['summarize', '요약'] : ['translate', '번역'];
    const other = again && action(label, (b) => {
      b.textContent = `${label} 중…`;
      again(next);
    });

    show(
      at,
      [...contents(data, url), source, sound, hint, phone],
      [...first, toggle, save, ...memo, ...(other ? [other] : []), action('닫기', close)],
    );

    const setting = await send('getVoiceName');
    voice = await tts.find(setting?.data);
    if (data.to === 'en') voice = tts.english() ?? voice;
    if (id !== job) return; // 기다리는 동안 닫혔다
    if (voice) {
      toggle.hidden = false;
      // 요약(V·링크 드롭)만 바로 읽는다. 번역은 [▶ 읽기]를 눌렀을 때만.
      if (mode === 'summarize') play();
      else toggle.textContent = '▶ 읽기';
    } else {
      hint.textContent = '한국어 음성이 없어 읽지 못해요. Windows 설정에서 한국어 음성을 추가하세요.';
      hint.hidden = false;
    }
  }

  // read()가 돌려준 글 { text, title, url }을 요약(mode에 따라 번역·단어 뜻)해 at 자리에 보여 준다.
  // read()가 이미 만든 결과(data)를 함께 주면 그대로 보여 준다(영상).
  // read()가 { kind, message } 오류를 던지면 그대로 안내한다.
  // canSwitch면 결과에 요약 ↔ 번역 버튼을 둔다.
  async function summarize(read, at, { mode: nextMode = 'summarize', canSwitch = false } = {}) {
    if (busy) return;
    busy = true;
    mode = nextMode;
    const id = ++job;
    onState('run');
    tts.stop();
    for (const b of popup.querySelectorAll('button')) b.disabled = true;

    let page;
    let res;
    try {
      page = await read();
      if (id !== job) return; // 읽는 동안 닫혔으면 Gemini를 부르지 않는다
      res = page.data ? { ok: true, data: page.data } : await send('summarize', { text: page.text, title: page.title, url: page.url, mode });
    } catch (e) {
      if (!e.kind) console.error(e);
      res = e.kind ? { ok: false, kind: e.kind, message: e.message } : null;
    }
    if (id !== job) return;
    busy = false;
    onState(res?.ok ? 'done' : 'error');
    if (res?.ok && res.data.panel) close(); // 사이드 패널에 보여 줬다
    else if (res?.ok) showResult(at, page, res.data, canSwitch && ((next) => summarize(() => page, at, { mode: next, canSwitch })));
    else {
      const error = res ?? { kind: 'retry', message: '처리하지 못했어요. 다시 시도하세요.' };
      showError(at, error, () => summarize(read, at, { mode, canSwitch }), firstActions(canSwitch, page?.text));
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !host) return;
    if (!popup.hidden) e.visorUsed = true; // 이 Esc로 떠 있는 창(float.js)까지 닫지 않게
    close();
  }, true);

  return {
    send,
    action,
    memoAction,
    priceAction,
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
