// F15 ① 글 선택 → V 버튼 → 요약 팝업. F23: 옆의 [번역] 버튼, 단어만 고르면 단어 뜻. F29: [메모] 버튼. F30: 상품 페이지면 [가격 비교] 버튼. 팝업·TTS·저장은 popup.js가 맡는다.
// 버튼 줄: 기본은 [V][복사][⋯]. [⋯]를 누르면 같은 줄에 [넓히기][번역][메모][폰으로](상품 페이지면 [가격 비교])를 펼친다.
// [넓히기]는 누를 때마다 문장 → 문단 → 전체(content/select-tools.js), 한 번 더 누르면 처음 선택으로. 글을 1자 이상 고르면 띄우고, V·[번역]은 50자 규칙과 AI 금지 사이트를 따른다.
{
  const MIN_TEXT = 50;
  const MIN_PRODUCT_TEXT = 5; // 상품 페이지 (F30)
  const MAX_TEXT = 15000;
  const MAX_WORD = 30;
  const MAX_WORDS = 3;
  const WAIT_MS = 250; // 선택이 바뀐 뒤 확인하기까지
  const DRAG_WAIT_MS = 1000;
  const COPIED_MS = 1000;
  const ui = globalThis.VisorPopup;
  const tools = globalThis.VisorSelect; // content/select-tools.js
  const quick = globalThis.VisorQuick; // content/quick-translate.js 영어 드래그 바로 번역
  const guard = globalThis.VisorGuard;

  let bar = null; // 버튼 줄 [V][복사][⋯]
  let vButton = null;
  let translateButton = null;
  let memoButton = null;
  let priceButton = null;
  let selected = ''; // V 버튼을 누르면 요약할 글
  let wide = null; // [전체]로 넓힌 선택 { raw: 페이지 선택 글, text: 메뉴·광고를 뺀 글 }
  let widenButton = null;
  let phoneButton = null;
  let moreButton = null;
  let moreItems = []; // [⋯]를 눌러야 보이는 버튼
  let moreOpen = false;
  let canMore = new Map(); // 버튼 → 지금 글에 쓸 수 있는지
  const WIDEN = ['sentence', 'paragraph', 'whole'];
  const WIDEN_LABELS = ['문장', '문단', '전체'];
  let widenStep = 0; // 다음에 넓힐 단계. 3이면 다시 누를 때 처음 선택으로
  let original = null; // 넓히기 전의 선택 Range
  let widenedText = ''; // 넓히기로 바꾼 선택 글. 사용자가 선택을 바꾸면 넓히기를 처음부터
  let shadow = null; // 버튼 줄과 바로 번역 카드를 넣는 Shadow DOM

  function mount(css) {
    const root = ui.mount(css);
    shadow = root;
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
    const copy = tool('복사', '고른 글 복사', () => copyText(copy));
    widenButton = tool('넓히기', '', () => widenNext());
    phoneButton = tool('폰으로', '고른 글을 폰(텔레그램)으로 보내기', () => sendToPhone(phoneButton));
    moreButton = tool('⋯', '더 보기: 넓히기·번역·메모·폰으로', () => {
      setMore(!moreOpen);
      const { left, top } = bar.getBoundingClientRect();
      ui.place(bar, left, top); // 펼쳐 길어진 줄이 화면 밖으로 나가지 않게
    });
    // [⋯]를 누르면 같은 줄에 펼친다. 아래로 펼치면 영어 바로 번역 카드와 겹친다.
    moreItems = [widenButton, translateButton, memoButton, phoneButton, priceButton];
    bar.append(vButton, copy, moreButton, ...moreItems);
    bar.addEventListener('mousedown', (e) => e.preventDefault()); // 선택이 풀리지 않게
    bar.hidden = true;
    root.prepend(bar);
    ui.onChange = () => {
      bar.hidden = true;
      setMore(false);
      quick.stop();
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

  // ── 고른 곳 ── Shadow DOM 안에서 고르면 window.getSelection()은 바깥 요소만 가리킨다. 마지막으로 누른 곳의 shadowRoot를 기억해 그 안의 선택을 읽는다.
  let selectionRoot = null;
  function noteRoot(e) {
    const root = e.composedPath?.()[0]?.getRootNode?.();
    selectionRoot = root instanceof ShadowRoot && !ui.isOurs(e) ? root : null;
  }

  function currentSelection() {
    const outer = window.getSelection();
    if (!selectionRoot?.isConnected) return outer;
    const inner = selectionRoot.getSelection?.(); // 크롬의 shadowRoot.getSelection
    if (inner?.rangeCount && !inner.isCollapsed) return inner;
    let ranges = [];
    try {
      ranges = outer?.getComposedRanges?.({ shadowRoots: [selectionRoot] }) ?? [];
    } catch {
      ranges = outer?.getComposedRanges?.(selectionRoot) ?? []; // 예전 크롬의 인자 꼴
    }
    return ranges[0] && !ranges[0].collapsed ? composedSelection(outer, ranges[0]) : outer;
  }

  // getComposedRanges의 StaticRange를 Selection처럼 쓴다. 바꾸기(넓히기)는 바깥 선택에 경계를 넘겨 맡긴다.
  function composedSelection(outer, fixed) {
    const range = document.createRange();
    range.setStart(fixed.startContainer, fixed.startOffset);
    range.setEnd(fixed.endContainer, fixed.endOffset);
    return {
      rangeCount: 1,
      isCollapsed: false,
      anchorNode: range.startContainer,
      getRangeAt: () => range,
      toString: () => range.toString(),
      removeAllRanges: () => outer.removeAllRanges(),
      addRange: (r) => outer.setBaseAndExtent(r.startContainer, r.startOffset, r.endContainer, r.endOffset),
    };
  }

  function focusedElement() {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  const anchorElement = (selection) => {
    const at = selection.anchorNode;
    return at instanceof Element ? at : at?.parentElement;
  };

  // 입력창·비밀번호 칸에서는 버튼 줄을 띄우지 않는다.
  function isInput(selection) {
    return Boolean(focusedElement()?.matches('input, textarea, select') || anchorElement(selection)?.closest('input, textarea'));
  }

  // contenteditable 편집기(메일 쓰기·블로그 편집기 등): 버튼 줄만 띄우고 영어 바로 번역은 하지 않는다.
  function isRichEditor(selection) {
    return Boolean(focusedElement()?.isContentEditable || anchorElement(selection)?.isContentEditable);
  }

  function siteHosts() {
    const parents = [...(location.ancestorOrigins ?? [])].map((o) => o.replace(/^\w+:\/\//, '').replace(/:\d+$/, ''));
    return [location.hostname, ...parents].filter(Boolean);
  }

  // 글자 1자 이상이면 버튼 줄을 띄운다. 입력창·비밀번호 칸은 뺀다.
  function readSelection() {
    const selection = currentSelection();
    const text = selection?.toString().trim() ?? '';
    return text && !isInput(selection) ? text.slice(0, MAX_TEXT) : '';
  }

  // V·[번역]은 50자 이상, 단어, 상품 페이지의 짧은 글일 때만
  const enoughForV = (text) =>
    text.length >= MIN_TEXT || isWord(text) || (text.length >= MIN_PRODUCT_TEXT && Boolean(globalThis.VisorPrice?.isProductPage?.()));

  function tool(label, title, onClick) {
    const b = ui.action(label, onClick);
    b.className = 'translate tool';
    b.title = title;
    b.setAttribute('aria-label', title);
    return b;
  }

  // 선택을 넓혀 실제 페이지 선택을 바꾸고, 버튼 줄은 그대로 두고 V·메모가 넓힌 글로 동작하게 한다.
  function widen(kind) {
    if (ui.busy) return;
    const selection = currentSelection();
    if (!selection?.rangeCount) return;
    let result;
    try {
      result = tools[kind](selection.getRangeAt(0));
    } catch (e) {
      console.warn('VISOR 선택 넓히기:', e.message);
      return;
    }
    selection.removeAllRanges();
    selection.addRange(result.range);
    const raw = readSelection();
    wide = result.text ? { raw, text: result.text.slice(0, MAX_TEXT), full: result.text } : null;
    widenedText = raw;
    clearTimeout(timer);
    check();
  }

  // [넓히기]: 누를 때마다 문장 → 문단 → 전체, 한 번 더 누르면 처음 선택으로
  function widenNext() {
    const selection = currentSelection();
    if (ui.busy || !selection?.rangeCount) return;
    if (widenStep < WIDEN.length) {
      if (widenStep === 0) original = selection.getRangeAt(0).cloneRange();
      widen(WIDEN[widenStep]);
      widenStep++;
    } else {
      widenStep = 0;
      wide = null;
      if (original) {
        selection.removeAllRanges();
        selection.addRange(original);
      }
      widenedText = readSelection();
      clearTimeout(timer);
      check();
    }
    renderWiden();
  }

  function renderWiden() {
    const label = widenStep < WIDEN.length ? `넓히기 · ${WIDEN_LABELS[widenStep]}` : '처음으로';
    widenButton.textContent = label;
    widenButton.title = widenStep < WIDEN.length ? `선택을 ${WIDEN_LABELS[widenStep]}까지 넓히기${widenStep === 2 ? ' (메뉴·광고 제외)' : ''}` : '처음 고른 글로 되돌리기';
    widenButton.setAttribute('aria-label', widenButton.title);
  }

  // [⋯] 펼치기·접기. 지금 글에 쓸 수 없는 버튼(번역·가격 비교 등)은 펼쳐도 숨긴다.
  function setMore(open) {
    moreOpen = open;
    if (!moreButton) return;
    moreButton.setAttribute('aria-expanded', String(open));
    moreButton.textContent = open ? '⋯ 접기' : '⋯';
    for (const b of moreItems) b.hidden = !open || !canMore.get(b);
  }

  // 고른 글을 제목·주소와 함께 폰으로(F20). AI를 쓰지 않는다.
  async function sendToPhone(button) {
    const text = wide && wide.raw === readSelection() ? wide.full : currentSelection().toString().trim();
    if (!text) return;
    button.disabled = true;
    button.textContent = '보내는 중…';
    const res = await ui.send('sendText', { text, title: document.title, url: pageUrl() });
    button.textContent = res?.ok ? '보냈어요' : '다시 시도';
    button.title = res?.ok ? '' : (res?.message ?? '보내지 못했어요.');
    button.disabled = Boolean(res?.ok);
  }

  async function copyText(button) {
    const text = wide && wide.raw === readSelection() ? wide.full : currentSelection().toString();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      document.execCommand('copy'); // 페이지가 클립보드를 막았으면 지금 선택을 복사한다
    }
    ui.send('clipAdd', { text }); // 복사 기록(붙여넣기 칩·Alt+Shift+V 목록)
    button.textContent = '복사했어요';
    setTimeout(() => (button.textContent = '복사'), COPIED_MS);
  }

  let timer;
  let turn = 0; // 선택이 바뀌면 올라가, 늦게 온 답을 버린다
  let dragging = false;
  let point = null; // 마우스를 뗀 자리

  function hide() {
    quick.stop();
    if (bar && !ui.busy) bar.hidden = true;
  }

  // 마우스를 뗀 자리가 없으면(키보드 선택 등) 선택한 글의 끝에 둔다.
  function buttonPlace() {
    if (point) return point;
    const { right, bottom } = [...currentSelection().getRangeAt(0).getClientRects()].at(-1) ?? { right: 0, bottom: 0 };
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
    const user = text !== widenedText; // 넓히기가 아니라 사용자가 선택을 바꿨다
    if (user) {
      widenStep = 0;
      original = null;
      widenedText = '';
    }
    const shown = wide?.raw === text ? wide.text : text; // [전체]면 메뉴·광고를 뺀 글
    if (shown === selected && bar?.isConnected && !bar.hidden) return; // 이미 떠 있다
    const id = ++turn;
    const ban = guard.listReason(new URL(pageUrl()).hostname) || guard.pageReason(document); // 바깥 페이지가 아니라 글이 있는 프레임을 본다
    const res = await ui.send('prepare', { hosts: siteHosts(), url: ban ? '' : pageUrl() }); // 이미 막힌 페이지면 더 확인하지 않는다
    if (id !== turn || !res?.ok || !res.data.show || ui.busy || readSelection() !== text) return;
    mount(res.data.css);
    selected = shown;
    const reason = ban || res.data.reason;
    if (reason) logBan(reason);
    vButton.hidden = Boolean(reason) || !enoughForV(text); // AI 금지 사이트·50자 규칙은 V·[번역]에만
    canMore = new Map([
      [widenButton, true],
      [translateButton, !vButton.hidden && !isWord(text)],
      [memoButton, true],
      [phoneButton, true],
      [priceButton, Boolean(globalThis.VisorPrice?.isProduct())],
    ]);
    phoneButton.textContent = '폰으로';
    phoneButton.disabled = false;
    renderWiden();
    setMore(user ? false : moreOpen); // 새로 고르면 접는다. 넓히는 중에는 펼친 채로
    memoButton.textContent = '메모';
    memoButton.disabled = false;
    vButton.title = isWord(text) ? 'VISOR로 단어 뜻 보기' : 'VISOR로 요약';
    vButton.setAttribute('aria-label', vButton.title);
    const { x, y } = buttonPlace();
    ui.place(bar, x + 8, y + 8);
    // 영어면 0.4초 뒤 바로 번역 카드(설정을 껐거나 AI 금지 사이트면 하지 않는다)
    if (res.data.quick && !reason && !isRichEditor(currentSelection())) quick.start(text, { root: shadow, bar, url: pageUrl(), word: isWord(text) });
    else quick.stop();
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

  // 페이지가 pointerdown을 막으면 mouse 이벤트가 오지 않으므로 pointer 이벤트도 받는다. 같은 동작이 두 번 와도 checkSoon이 한 번으로 모은다.
  for (const type of ['pointerdown', 'mousedown']) window.addEventListener(type, (e) => (noteRoot(e), onDown(e)), true);
  for (const type of ['pointerup', 'mouseup']) window.addEventListener(type, onUp, true);

  // SPA 페이지 이동(history 변경): 지난 페이지의 버튼 줄·넓히기를 지우고, 다음 선택은 새 페이지 기준(AI 금지 여부 포함)으로 다시 본다.
  function resetPage() {
    turn++;
    clearTimeout(timer);
    widenStep = 0;
    original = null;
    wide = null;
    widenedText = '';
    selected = '';
    hide();
  }
  window.navigation?.addEventListener('navigatesuccess', resetPage);
  window.addEventListener('popstate', resetPage, true);

  // 키보드 선택과, mouseup을 받지 못한 선택. 끄는 중이면 멈출 때까지 더 기다린다.
  document.addEventListener('selectionchange', () => checkSoon(dragging ? DRAG_WAIT_MS : WAIT_MS), true);

  // 고른 글이 움직일 때만 숨긴다. 자동으로 넘어가는 배너처럼 다른 곳의 스크롤은 무시한다.
  window.addEventListener('scroll', (e) => e.target.contains?.(currentSelection()?.anchorNode) && hide(), {
    capture: true,
    passive: true,
  });
}
