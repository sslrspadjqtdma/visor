// F19 떠 있는 VISOR 창: 사이드 패널 화면(sidepanel.html)을 페이지 위에 iframe으로 띄운다.
// 서비스 워커(js/float.js)가 Alt+V나 툴바 아이콘을 눌렀을 때 맨 바깥 페이지에만 넣는다. 저장소는 서비스 워커를 거쳐 쓴다.
globalThis.VisorFloat ??= (() => {
  const MIN = { width: 300, height: 260 };
  const DEFAULT = { width: 380, height: 680 };
  const GAP = 16; // 처음 띄울 때 화면 가장자리 여백

  let host = null;
  let win = null; // 창
  let box = null; // 사용자가 정한 { left, top, width, height }. 화면이 좁아져도 그대로 기억한다
  let stop = null; // 닫을 때 페이지에 건 이벤트를 모두 푼다
  let grip = null; // 창 이동 손잡이

  const isOpen = () => Boolean(host?.isConnected);
  const send = (type, data) => chrome.runtime.sendMessage({ type, ...data }).catch(() => {}); // 확장프로그램을 새로고침했으면 받는 곳이 없다

  function node(tag, className) {
    const n = document.createElement(tag);
    n.className = className;
    return n;
  }

  // ── 자리 ── 언제나 화면 안에 놓는다.
  const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));

  function fit({ left, top, width, height }) {
    const w = clamp(width, MIN.width, innerWidth);
    const h = clamp(height, MIN.height, innerHeight);
    return { left: clamp(left, 0, innerWidth - w), top: clamp(top, 0, innerHeight - h), width: w, height: h };
  }

  function place() {
    for (const [name, value] of Object.entries(fit(box))) win.style[name] = `${value}px`;
  }

  // 손잡이를 끄는 동안 change(처음 자리, 움직인 거리)로 자리를 바꾸고, 놓으면 저장한다.
  function draggable(handle, change) {
    handle.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted || e.button !== 0) return;
      e.preventDefault();
      const start = fit(box);
      const { clientX, clientY } = e;
      handle.setPointerCapture(e.pointerId);
      win.classList.add('moving'); // iframe이 마우스를 가로채지 않게
      const move = (m) => {
        box = fit(change(start, m.clientX - clientX, m.clientY - clientY));
        place();
      };
      const end = () => {
        win.classList.remove('moving');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('lostpointercapture', end);
        send('floatBox', { box });
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', end); // 놓거나 취소되면 온다
    });
  }

  // ── 놓기 ── 크롬은 같은 탭의 다른 출처 iframe에 끌어다 놓는 것을 막는다. 끄는 동안 창 위에 투명한 판을 덮어 대신 받아 넘긴다.
  function initDrop(drop, on) {
    const show = (visible) => (drop.hidden = !visible);
    // 드롭 경로 확인용 기록(개발자 도구 콘솔, 기본 수준 '자세히'에서 보임)
    const log = (step, e, extra = {}) => console.debug('[VISOR drop]', step, [...(e.dataTransfer?.types ?? [])], { textLength: e.dataTransfer?.getData('text/plain').length ?? 0, selectionLength: String(getSelection() ?? '').length, target: e.target?.nodeName, ...extra });
    // 컴퓨터에서 끌어온 파일(페이지에서 시작하지 않은 Files 끌기)은 판을 덮지 않아, 창 안의 [폰으로 보내기]가 직접 받는다.
    // 페이지의 이미지도 Files를 갖고 오므로 페이지에서 시작한 끌기인지(dragstart)로 가른다.
    let pageDrag = false;
    on('dragstart', (e) => {
      pageDrag = true;
      log('1 page dragstart', e, { trusted: e.isTrusted });
    });
    on('dragenter', (e) => e.isTrusted && (pageDrag || !e.dataTransfer?.types.includes('Files')) && show(true));
    on('dragleave', (e) => !e.relatedTarget && show(false));
    on('dragend', () => ((pageDrag = false), show(false)));
    on('drop', () => ((pageDrag = false), show(false)));
    const accept = (e) => {
      if (e.type === 'dragenter') log('2 overlay dragenter', e);
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      drop.classList.add('over');
    };
    drop.addEventListener('dragenter', accept);
    drop.addEventListener('dragover', accept);
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      show(false);
      drop.classList.remove('over');
      log('3 overlay drop', e, { trusted: e.isTrusted });
      if (!e.isTrusted) return;
      const data = e.dataTransfer;
      // 스크립트도 이미지도 불러오지 않는 문서에서 이미지 주소만 꺼낸다.
      const image = new DOMParser().parseFromString(data.getData('text/html'), 'text/html').querySelector('img[src]');
      // selection: 위키백과처럼 링크가 많은 글을 링크 위에서 끌면 크롬은 링크를 끈 것으로 넘기므로, 고른 글도 함께 보낸다.
      const payload = { text: data.getData('text/plain'), links: data.getData('text/uri-list'), image: image?.getAttribute('src') ?? '', isLink: data.types.includes('text/uri-list'), selection: String(getSelection() ?? '') };
      console.debug('[VISOR drop]', '4 send floatDrop', [...data.types], { textLength: payload.text.length, selectionLength: payload.selection.length, isLink: payload.isLink, image: Boolean(payload.image), extensionAlive: Boolean(chrome.runtime?.id) });
      chrome.runtime.sendMessage({ type: 'floatDrop', ...payload }).then(
        (res) => console.debug('[VISOR drop]', '4 floatDrop answer', res),
        (err) => console.debug('[VISOR drop]', '4 floatDrop failed', String(err)),
      );
    });
  }

  // ── 열고 닫기 ──

  function remove() {
    stop?.abort();
    host?.remove();
    host = null;
  }

  // 사용자가 닫았다. 페이지를 옮겨도 다시 띄우지 않는다.
  function close() {
    remove();
    send('floatClosed');
  }

  // src: token이 붙은 sidepanel.html 주소. back이면 페이지를 옮겨 다시 띄우는 것이라, 조용히 나타나고 초점도 가져가지 않는다.
  // 띄우지 못하면 false.
  function open({ src, css, holo, saved, back }) {
    const root = document.documentElement;
    if (!(root instanceof HTMLElement) || document.contentType === 'application/pdf') return false;
    for (const old of document.querySelectorAll('visor-float')) old.remove(); // 확장프로그램을 새로고침하기 전의 창

    stop = new AbortController();
    const on = (type, listener) => window.addEventListener(type, listener, { capture: true, signal: stop.signal });

    host = document.createElement('visor-float');
    host.style.cssText = 'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important;';
    const shadow = host.attachShadow({ mode: 'closed' }); // 페이지가 iframe 주소를 읽지 못하게
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    shadow.adoptedStyleSheets = [sheet];

    win = node('div', 'win');
    win.dataset.holo = back ? 'off' : holo;
    const frame = node('iframe', 'frame');
    frame.title = 'VISOR';
    frame.allow = 'autoplay; clipboard-write'; // 페이지에서 누른 것만으로도 결과를 읽을 수 있게
    frame.src = src;
    if (!back) frame.addEventListener('load', () => frame.focus(), { once: true });
    grip = node('div', 'grip');
    grip.title = '끌어서 옮기기';
    const size = node('div', 'size');
    size.title = '끌어서 크기 바꾸기';
    const drop = node('div', 'drop');
    drop.textContent = 'SUMMARY에 놓기 · 글·링크·영상·상품명·이미지';
    drop.hidden = true;
    win.append(frame, node('div', 'edge'), node('div', 'line'), grip, size, drop);
    shadow.append(win);

    box = saved ?? { ...DEFAULT, left: innerWidth - DEFAULT.width - GAP, top: GAP, height: Math.min(DEFAULT.height, innerHeight - GAP * 2) };
    place();
    draggable(grip, (b, x, y) => ({ ...b, left: b.left + x, top: b.top + y }));
    // 왼쪽 위는 그대로 두고 키운다.
    draggable(size, (b, x, y) => ({
      ...b,
      width: clamp(b.width + x, MIN.width, innerWidth - b.left),
      height: clamp(b.height + y, MIN.height, innerHeight - b.top),
    }));
    on('resize', place);
    on('pagehide', (e) => e.isTrusted && remove()); // 뒤로 가기로 되살아난 페이지에 옛 창이 남지 않게
    initDrop(drop, on);
    on('keydown', (e) => {
      // 요약 팝업을 닫은 Esc(popup.js)나 전체 화면을 끝내는 Esc로는 닫지 않는다.
      if (e.isTrusted && e.key === 'Escape' && !e.isComposing && !e.visorUsed && !document.fullscreenElement) close();
    });

    root.append(host);
    try {
      host.popover = 'manual';
      host.showPopover(); // 페이지의 어떤 요소보다 위에
    } catch {
      // 올리지 못해도 z-index로 보인다
    }
    return true;
  }

  // F34 캡처하는 동안 창을 숨긴다. 숨길 때는 화면에서 지워질 때까지 기다린다.
  function hide(on) {
    if (!host) return;
    host.style.setProperty('visibility', on ? 'hidden' : 'visible', 'important');
    if (on) return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }

  // 손잡이가 창 안 제목 줄의 버튼([알림]·✕)을 덮지 않게, 창(iframe)이 알려 준 버튼 줄 너비만큼 오른쪽을 비운다.
  function setGrip(right) {
    if (!grip || !Number.isFinite(right)) return;
    grip.style.right = `${Math.max(60, Math.min(Math.round(right), (box?.width ?? DEFAULT.width) - 60))}px`;
  }

  return {
    close,
    remove,
    hide,
    setGrip,
    isOpen,
    open,
    // → 'open' | 'closed' | 'refused'
    toggle(options) {
      if (isOpen()) {
        close();
        return 'closed';
      }
      return open(options) ? 'open' : 'refused';
    },
  };
})();
