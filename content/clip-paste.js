// 복사 기록 붙여넣기: VISOR [복사] 뒤 10분 안에 입력칸(input·textarea·contenteditable)을 고르면 커서 옆에 [붙여넣기] 칩을 3초 띄우고,
// 입력칸에서 Alt+Shift+V를 누르면 최근 5개 목록(↑↓·Enter·클릭으로 넣기, Esc 닫기)을 띄운다. 웹페이지(콘텐츠 스크립트)와 새 탭 HUD·미니 HUD가 함께 쓴다.
// 비밀번호 칸은 언제나 뺀다. 기록은 서비스 워커(js/clip-history.js)에 있고, 글은 사용자가 누를 때만 받는다. 화면은 닫힌 Shadow DOM.
(() => {
  if (globalThis.VisorClip) return; // 두 번 넣었다
  globalThis.VisorClip = true;

  const CHIP_MS = 3000;
  const MAX_LABEL = 60;
  const GAP = 6;
  const CSS = `
    :host { all: initial; }
    .chip, .list { position: fixed; z-index: 2147483647; font: 13px/1.4 'Pretendard', 'Malgun Gothic', system-ui, sans-serif; color: #e2f3fd; }
    .chip { padding: 3px 10px; border: 1px solid #38bdf8; border-radius: 12px; background: #03080e; box-shadow: 0 0 10px rgb(56 189 248 / 50%); color: #38bdf8; cursor: pointer; font-weight: 700; }
    .list { min-width: 220px; max-width: min(420px, calc(100vw - 24px)); padding: 4px; border: 1px solid #1d4a66; border-radius: 6px; background: #050d16; box-shadow: 0 6px 24px rgb(0 0 0 / 50%); }
    .head { padding: 4px 8px; color: #93b5c9; font-size: 11px; }
    .item { padding: 6px 8px; border-radius: 4px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item[aria-selected='true'] { background: #0c2a3d; color: #38bdf8; }
    .empty { padding: 6px 8px; color: #93b5c9; }
    [hidden] { display: none !important; }
  `;

  let root = null;
  let chip = null;
  let list = null;
  let chipTimer;
  let target = null; // 넣을 입력칸
  let items = [];
  let index = 0;

  async function send(type) {
    try {
      const res = await chrome.runtime.sendMessage({ type });
      return res?.ok ? res.data : null;
    } catch {
      return null; // 확장프로그램을 새로고침했다
    }
  }

  // 붙여넣을 수 있는 칸. 비밀번호 칸은 언제나 뺀다.
  function isField(el) {
    if (el instanceof HTMLInputElement) {
      if (el.type === 'password' || /password/i.test(el.autocomplete)) return false;
      return ['text', 'search', 'email', 'url', 'tel'].includes(el.type) && !el.readOnly && !el.disabled;
    }
    if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
    return el instanceof HTMLElement && el.isContentEditable;
  }

  function mount() {
    if (root) return;
    const host = document.createElement('visor-clip');
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = '붙여넣기';
    chip.hidden = true;
    list = document.createElement('div');
    list.className = 'list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    root.append(style, chip, list);
    // 누르는 동안 입력칸의 초점과 커서가 그대로 있게 한다.
    for (const el of [chip, list]) el.addEventListener('mousedown', (e) => e.preventDefault());
    chip.addEventListener('click', async (e) => {
      if (!e.isTrusted) return;
      hideChip();
      const [first] = (await send('clipList')) ?? [];
      if (first) insert(target, first);
    });
    document.documentElement.append(host);
  }

  // 커서 자리(화면 좌표). input·textarea는 같은 글꼴의 보이지 않는 거울 상자로 잰다.
  function caretPoint(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      const selection = getSelection();
      const rect = selection?.rangeCount ? [...selection.getRangeAt(0).getClientRects()].at(-1) : null;
      if (rect) return { x: rect.right, y: rect.top, bottom: rect.bottom };
      const box = el.getBoundingClientRect();
      return { x: box.left, y: box.top, bottom: box.bottom };
    }
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const mirror = document.createElement('div');
    for (const name of ['font', 'letterSpacing', 'padding', 'border', 'boxSizing', 'lineHeight', 'textTransform', 'wordSpacing', 'tabSize']) mirror.style[name] = style[name];
    Object.assign(mirror.style, {
      position: 'fixed',
      left: '-99999px',
      top: '0',
      width: `${box.width}px`,
      visibility: 'hidden',
      whiteSpace: el instanceof HTMLTextAreaElement ? 'pre-wrap' : 'pre',
      overflowWrap: 'break-word',
    });
    mirror.textContent = el.value.slice(0, el.selectionEnd ?? el.value.length);
    const mark = document.createElement('span');
    mark.textContent = '​';
    mirror.append(mark);
    document.documentElement.append(mirror);
    const x = box.left + mark.offsetLeft - el.scrollLeft;
    const y = box.top + mark.offsetTop - el.scrollTop;
    const height = mark.offsetHeight;
    mirror.remove();
    const clampX = Math.min(Math.max(x, box.left), box.right);
    const clampY = Math.min(Math.max(y, box.top), box.bottom - height);
    return { x: clampX, y: clampY, bottom: clampY + height };
  }

  // 커서 오른쪽 아래. 화면 밖으로 나가지 않게.
  function place(el, at) {
    el.hidden = false;
    const { width, height } = el.getBoundingClientRect();
    const below = at.bottom + GAP + height <= innerHeight;
    el.style.left = `${Math.max(GAP, Math.min(at.x + GAP, document.documentElement.clientWidth - width - GAP))}px`;
    el.style.top = `${below ? at.bottom + GAP : Math.max(GAP, at.y - GAP - height)}px`;
  }

  function hideChip() {
    clearTimeout(chipTimer);
    if (chip) chip.hidden = true;
  }

  function showChip(el) {
    mount();
    target = el;
    place(chip, caretPoint(el));
    clearTimeout(chipTimer);
    chipTimer = setTimeout(hideChip, CHIP_MS);
  }

  // 커서 자리에 넣는다. execCommand('insertText')가 안 되면 value를 고치고 input 이벤트를 보낸다.
  function insert(el, text) {
    if (!el?.isConnected || !isField(el)) return;
    el.focus();
    let done = false;
    try {
      done = document.execCommand('insertText', false, text);
    } catch {
      done = false;
    }
    if (done) return;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const start = el.selectionStart ?? el.value.length;
      el.setRangeText(text, start, el.selectionEnd ?? start, 'end');
    } else {
      const selection = getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
  }

  // ── Alt+Shift+V 목록 ──

  function renderList() {
    const rows = items.map((text, i) => {
      const row = document.createElement('div');
      row.className = 'item';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(i === index));
      const line = text.replace(/\s+/g, ' ').trim();
      row.textContent = line.length > MAX_LABEL ? `${line.slice(0, MAX_LABEL)}…` : line;
      row.title = text.slice(0, 500);
      row.addEventListener('click', (e) => e.isTrusted && pick(i));
      return row;
    });
    const head = document.createElement('div');
    head.className = 'head';
    head.textContent = 'VISOR 복사 기록 · ↑↓ Enter · Esc';
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '복사 기록이 없어요. VISOR의 [복사]로 복사한 글이 여기에 모여요.';
    list.replaceChildren(head, ...(rows.length ? rows : [empty]));
  }

  async function openList(el) {
    mount();
    hideChip();
    target = el;
    items = (await send('clipList')) ?? [];
    if (el.getRootNode().activeElement !== el) return; // 그사이 다른 곳을 골랐다
    index = 0;
    renderList();
    place(list, caretPoint(el));
  }

  const isOpen = () => Boolean(list && !list.hidden);

  function closeList() {
    if (list) list.hidden = true;
  }

  function pick(i) {
    const text = items[i];
    closeList();
    if (text) insert(target, text);
  }

  // 페이지보다 먼저(window 캡처 단계) 받는다.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || e.isComposing) return;
      if (isOpen()) {
        const moves = { ArrowDown: 1, ArrowUp: -1 };
        if (e.key in moves && items.length) {
          index = (index + moves[e.key] + items.length) % items.length;
          renderList();
        } else if (e.key === 'Enter') pick(index);
        else if (e.key === 'Escape') closeList();
        else return closeList(); // 다른 키는 그대로 입력한다
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.code !== 'KeyV') return;
      const el = e.composedPath()[0];
      if (!isField(el)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openList(el);
    },
    true,
  );

  // 입력칸을 고르면, 10분 안에 복사한 글이 있을 때만 칩을 띄운다.
  window.addEventListener(
    'focusin',
    async (e) => {
      const el = e.composedPath()[0];
      if (!e.isTrusted || !isField(el)) return;
      const state = await send('clipState');
      if (state?.fresh && el.isConnected && el.getRootNode().activeElement === el) showChip(el);
    },
    true,
  );

  window.addEventListener(
    'focusout',
    (e) => {
      if (e.composedPath()[0] !== target) return;
      hideChip();
      closeList();
    },
    true,
  );
  // 입력칸이 움직일 때만 닫는다. 자동으로 넘어가는 배너 같은 다른 곳의 스크롤은 무시한다.
  window.addEventListener(
    'scroll',
    (e) => {
      if (!target || !(e.target === document || e.target.contains?.(target))) return;
      hideChip();
      closeList();
    },
    { capture: true, passive: true },
  );
})();
