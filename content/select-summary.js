// F15 ① 글 선택 → V 버튼 → 요약 팝업. F23: 옆의 [번역] 버튼, 단어만 고르면 단어 뜻. F29: [메모] 버튼. F30: 상품 페이지면 [가격 비교] 버튼. 팝업·TTS·저장은 popup.js가 맡는다.
{
  const MIN_TEXT = 50;
  const MIN_PRODUCT_TEXT = 5; // 상품 페이지 (F30)
  const MAX_TEXT = 15000;
  const MAX_WORD = 30;
  const MAX_WORDS = 3;
  const WAIT_MS = 250; // 선택이 바뀐 뒤 확인하기까지
  const DRAG_WAIT_MS = 1000;
  const ui = globalThis.VisorPopup;
  const guard = globalThis.VisorGuard;

  let bar = null; // V·[번역]·[메모] 버튼
  let vButton = null;
  let translateButton = null;
  let memoButton = null;
  let priceButton = null;
  let selected = ''; // V 버튼을 누르면 요약할 글

  function mount(css) {
    const root = ui.mount(css);
    if (bar) return;
    vButton = ui.action('V', () => run(isWord(selected) ? 'word' : 'summarize', vButton));
    vButton.className = 'v';
    translateButton = ui.action('번역', () => run('translate', translateButton));
    translateButton.className = 'translate';
    translateButton.title = 'VISOR로 번역';
    memoButton = ui.memoAction(() => ({ text: selected, url: pageUrl() }));
    memoButton.className = 'translate';
    memoButton.title = 'VISOR 메모로 저장 (AI를 쓰지 않음)';
    priceButton = ui.priceAction(() => selected);
    priceButton.className = 'translate';
    bar = document.createElement('div');
    bar.className = 'bar';
    bar.append(vButton, translateButton, memoButton, priceButton);
    bar.addEventListener('mousedown', (e) => e.preventDefault()); // 선택이 풀리지 않게
    bar.hidden = true;
    root.prepend(bar);
    ui.onChange = () => {
      bar.hidden = true;
      for (const b of bar.children) {
        b.disabled = false;
        b.classList.remove('busy');
      }
    };
  }

  // 1~3단어만 골랐으면 단어 모드. 주소나 숫자만 고른 것은 뺀다.
  function isWord(text) {
    return (
      text.length <= MAX_WORD &&
      text.split(/\s+/).length <= MAX_WORDS &&
      /\p{L}{2}/u.test(text) &&
      /^[\p{L}\p{M}\p{N}\s'’".,!?()-]+$/u.test(text)
    );
  }

  // 주소가 없는 iframe(about:blank·srcdoc)은 바깥 페이지 주소를 쓴다.
  const pageUrl = () => (/^(https?|file):/.test(location.href) ? location.href : document.baseURI);

  function run(mode, clicked) {
    if (ui.busy) return;
    const { left, top } = bar.getBoundingClientRect();
    const page = { text: selected, title: document.title, url: pageUrl() };
    for (const b of bar.children) b.disabled = true;
    clicked.classList.add('busy');
    ui.summarize(() => page, { left, top }, { mode, canSwitch: true });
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

  function siteHosts() {
    const parents = [...(location.ancestorOrigins ?? [])].map((o) => o.replace(/^\w+:\/\//, '').replace(/:\d+$/, ''));
    return [location.hostname, ...parents].filter(Boolean);
  }

  function readSelection() {
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? '';
    const enough = text.length >= MIN_TEXT || isWord(text) || (text.length >= MIN_PRODUCT_TEXT && globalThis.VisorPrice?.isProductPage?.());
    return enough && !isEditing(selection) ? text.slice(0, MAX_TEXT) : '';
  }

  let timer;
  let turn = 0; // 선택이 바뀌면 올라가, 늦게 온 답을 버린다
  let dragging = false;
  let point = null; // 마우스를 뗀 자리

  const hide = () => bar && !ui.busy && (bar.hidden = true);

  // 마우스를 뗀 자리가 없으면(키보드 선택 등) 선택한 글의 끝에 둔다.
  function buttonPlace() {
    if (point) return point;
    const { right, bottom } = [...window.getSelection().getRangeAt(0).getClientRects()].at(-1) ?? { right: 0, bottom: 0 };
    return { x: right, y: bottom };
  }

  // AI 이용을 금지한 페이지에서는 [메모]만 띄운다. 이유는 페이지마다 한 번만 콘솔에 적는다.
  let logged = '';
  function logBan(reason) {
    if (logged === location.href + reason) return;
    logged = location.href + reason;
    guard.log(reason);
  }

  async function check() {
    if (ui.busy || !chrome.runtime?.id) return;
    const text = readSelection();
    if (!text) return hide();
    if (text === selected && bar?.isConnected && !bar.hidden) return; // 이미 떠 있다
    const id = ++turn;
    const ban = guard.listReason(new URL(pageUrl()).hostname) || guard.pageReason(document); // 바깥 페이지가 아니라 글이 있는 프레임을 본다
    const res = await ui.send('prepare', { hosts: siteHosts(), url: ban ? '' : pageUrl() }); // 이미 막힌 페이지면 더 확인하지 않는다
    if (id !== turn || !res?.ok || !res.data.show || ui.busy || readSelection() !== text) return;
    mount(res.data.css);
    selected = text;
    const reason = ban || res.data.reason;
    if (reason) logBan(reason);
    priceButton.hidden = !globalThis.VisorPrice?.isProduct();
    vButton.hidden = Boolean(reason);
    translateButton.hidden = Boolean(reason) || isWord(text);
    memoButton.textContent = '메모';
    memoButton.disabled = false;
    vButton.title = isWord(text) ? 'VISOR로 단어 뜻 보기' : 'VISOR로 요약';
    vButton.setAttribute('aria-label', vButton.title);
    const { x, y } = buttonPlace();
    ui.place(bar, x + 8, y + 8);
  }

  function checkSoon(delay) {
    clearTimeout(timer);
    timer = setTimeout(check, delay);
  }

  // window의 캡처 단계에서 페이지보다 먼저 받는다. 페이지가 이벤트를 막아도 놓치지 않는다.
  function onDown(e) {
    if (ui.isOurs(e)) return;
    dragging = true;
    point = null;
    turn++;
    clearTimeout(timer);
    hide();
  }

  function onUp(e) {
    dragging = false;
    if (e.button !== 0 || ui.isOurs(e)) return;
    point = { x: e.clientX, y: e.clientY };
    checkSoon(0); // 클릭으로 선택이 풀리는 것은 mouseup 뒤에 반영된다
  }

  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mouseup', onUp, true);

  // 키보드 선택과, mouseup을 받지 못한 선택. 끄는 중이면 멈출 때까지 더 기다린다.
  document.addEventListener('selectionchange', () => checkSoon(dragging ? DRAG_WAIT_MS : WAIT_MS), true);

  // 고른 글이 움직일 때만 숨긴다. 자동으로 넘어가는 배너처럼 다른 곳의 스크롤은 무시한다.
  window.addEventListener('scroll', (e) => e.target.contains?.(window.getSelection()?.anchorNode) && hide(), {
    capture: true,
    passive: true,
  });
}
