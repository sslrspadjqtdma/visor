// F9·F27·F28·F30 알림 카드: 요약 팝업의 Shadow DOM(content/popup.js)과 스타일(popup.css)을 함께 쓴다.
// 웹페이지에는 서비스 워커(js/hud-alert.js)가 필요할 때 넣고, 새 탭과 사이드 패널은 처음부터 불러온다.
// 공통 스택: 오른쪽 위에 최대 3장만 보이고, 넘치면 "+N"을 둔다(누르면 모두 펼치기·접기). 숨은 카드는 보일 때부터 저절로 닫기를 센다.
globalThis.VisorMailCard ??= (() => {
  const CLOSE_MS = 8000;
  const SHOWN = 3; // 한 번에 보이는 카드
  const MAX_CARDS = 20; // 쌓아 두는 카드. 넘치면 오래된 것부터 지운다
  const ui = globalThis.VisorPopup;

  function node(tag, className, text = '') {
    const n = document.createElement(tag);
    n.className = className;
    n.textContent = text;
    return n;
  }

  const stack = node('div', 'cards'); // 새 카드가 위에 쌓인다
  const more = ui.action('', () => {
    expanded = !expanded;
    layout();
  });
  more.className = 'more-cards';
  let expanded = false;
  const timers = new WeakMap(); // 카드 → { start, hold } 저절로 닫기

  // 위에서 3장만 보이고 나머지는 숨긴다. 펼쳤으면 모두. 마지막 줄에 "+N"/"접기"
  function layout() {
    const cards = [...stack.children].filter((c) => c !== more);
    while (cards.length > MAX_CARDS) cards.pop().remove();
    if (cards.length <= SHOWN) expanded = false;
    cards.forEach((card, i) => {
      const hidden = !expanded && i >= SHOWN;
      if (hidden !== card.hidden) {
        card.hidden = hidden;
        if (hidden) timers.get(card)?.hold();
        else timers.get(card)?.start();
      }
    });
    const extra = cards.length - SHOWN;
    more.textContent = expanded ? '접기' : `+${extra}`;
    more.title = expanded ? '알림 카드 접기' : `알림 카드 ${extra}장 더 보기`;
    more.setAttribute('aria-label', more.title);
    if (extra > 0) stack.append(more);
    else more.remove();
  }

  const live = new Map(); // key → 지금 떠 있는 카드 { card, box, close }

  // 화면 위에 쌓지 않고 host 안에 그릴 자리 (사이드 패널의 SUMMARY 칸)
  const boxes = new WeakMap();
  function boxIn(host, css) {
    if (!boxes.has(host)) {
      const root = host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
      const box = node('div', 'cards inline');
      root.append(box);
      boxes.set(host, box);
    }
    return boxes.get(host);
  }

  // F30 내가 본 가격: 쇼핑몰별 가격과 본 날짜. 마우스를 올리면 그때 본 상품 이름이 나온다.
  function seenList({ title, rows }) {
    const box = node('div', 'seen');
    const list = node('ul', '');
    for (const { shop, name, price, unit, day, best } of rows) {
      const row = node('li', best ? 'best' : '');
      row.title = name;
      const cost = node('span', 'cost', price);
      if (unit) cost.append(node('span', 'hint', unit));
      row.append(node('span', 'shop', shop), cost, node('span', 'hint', day), node('span', 'lowest', best ? '최저' : ''));
      list.append(row);
    }
    box.append(node('p', 'hint', title), list);
    return box;
  }

  // sticky면 저절로 닫지 않는다. key가 같은 카드는 1장만 두고, 다시 띄우면 그 자리에서 바꾼다.
  // noClose면 [닫기] 버튼을 두지 않는다.
  // place: { host: 카드를 그릴 곳, onClose: 닫으면 부른다 }. 없으면 화면 위에 쌓는다.
  // F44 image: 미리보기 그림(data: 주소). blob URL로 바꿔 보여 주고 닫으면 놓는다.
  // closeAction: { type, data } [닫기]를 누르면 서비스 워커에 알린다(폰 사진을 다시 띄우지 않게).
  function preview(image) {
    const img = document.createElement('img');
    img.className = 'preview';
    img.alt = '미리보기';
    fetch(image)
      .then((res) => res.blob())
      .then((blob) => {
        img.src = URL.createObjectURL(blob);
      })
      .catch(() => img.remove());
    return img;
  }

  function show(css, { key, title, time, heading, lines, buttons, select, note, seen, input, failed, sticky, noClose, image, closeAction }, place = {}) {
    const card = node('div', failed ? 'mail failed' : 'mail');
    card.setAttribute('role', failed ? 'alert' : 'status');
    const head = node('div', 'mail-head', title);
    head.append(node('span', 'hint', time));
    const message = node('p', 'hint');
    const pick = node('label', 'pick');
    const actions = node('div', 'actions');
    const picture = typeof image === 'string' && image.startsWith('data:image/') ? preview(image) : null;

    let timer;
    const close = () => {
      clearTimeout(timer);
      card.remove();
      if (picture?.src.startsWith('blob:')) URL.revokeObjectURL(picture.src);
      place.onClose?.();
      if (box === stack) layout(); // 숨어 있던 카드가 올라온다
    };
    const dismiss = () => {
      if (closeAction) ui.send(closeAction.type, closeAction.data);
      close();
    };
    const countDown = () => {
      clearTimeout(timer);
      if (!sticky && !card.hidden) timer = setTimeout(close, CLOSE_MS);
    };
    timers.set(card, { start: countDown, hold: () => clearTimeout(timer) });
    const fail = (res) => (message.textContent = res?.message ?? '요청을 처리하지 못했어요.');

    // keep이면 눌러도 닫지 않는다. 답으로 글자가 오면 버튼 이름을 바꾸고, 버튼들이 오면 다시 그린다.
    const run = ({ label, type, data, keep }) =>
      ui.action(label, async (b) => {
        const res = await ui.send(type, data);
        if (!res?.ok) return fail(res);
        if (!keep) return close();
        message.textContent = '';
        if (typeof res.data === 'string') b.textContent = res.data;
        else if (res.data?.buttons) draw(res.data);
      });

    // 카드 위의 고르기: { label, value, options, type, data }. 고른 값을 value로 보내고, 답으로 다시 그린다.
    function picker({ label, value, options, type, data }) {
      const box = document.createElement('select');
      box.append(...options.map((o) => new Option(o, o, o === value, o === value)));
      box.addEventListener('change', async () => {
        box.disabled = true;
        const res = await ui.send(type, { ...data, value: box.value });
        if (res?.ok) {
          draw(res.data);
          return pick.querySelector('select')?.focus(); // 키보드로 이어서 바꿀 수 있게
        }
        box.value = value;
        box.disabled = false;
        fail(res);
      });
      return [node('span', 'hint', label), box];
    }

    // F30 가격 직접 입력: { label, type, data }. 입력한 값을 value로 보내고, 답으로 온 카드로 바꾼다.
    function form({ label, type, data }) {
      const row = node('div', 'pick');
      const field = document.createElement('input');
      field.inputMode = 'decimal';
      field.maxLength = 20;
      field.placeholder = label;
      field.setAttribute('aria-label', label);
      const save = ui.action('저장', submit);
      async function submit() {
        if (save.disabled) return;
        save.disabled = true;
        const res = await ui.send(type, { ...data, value: field.value });
        save.disabled = false;
        if (!res?.ok) return fail(res);
        if (card.isConnected) show(css, res.data.card, place);
      }
      // 페이지의 단축키로 넘어가지 않게 한다.
      for (const name of ['keydown', 'keypress', 'keyup']) field.addEventListener(name, (e) => e.stopPropagation());
      field.addEventListener('keydown', (e) => e.isTrusted && e.key === 'Enter' && !e.isComposing && submit());
      row.append(field, save);
      return row;
    }

    function draw(parts) {
      pick.replaceChildren(...(parts.select ? picker(parts.select) : []));
      message.textContent = parts.note ?? '';
      actions.replaceChildren(...parts.buttons.map(run), ...(noClose ? [] : [ui.action('닫기', dismiss)]));
    }

    draw({ buttons, select, note });
    card.append(head, ...(picture ? [picture] : []), pick, node('strong', '', heading), ...lines.map((line) => node('p', '', line)), ...(input ? [form(input)] : []), ...(seen ? [seenList(seen)] : []), message, actions);
    card.addEventListener('mouseenter', () => clearTimeout(timer)); // 마우스를 올려 두면 닫지 않는다
    card.addEventListener('mouseleave', countDown);

    const box = place.host ? boxIn(place.host, css) : stack;
    const old = key && live.get(key);
    const open = old && old.box.contains(old.card) && old.box.isConnected;
    if (key) live.set(key, { card, box, close });
    if (open && old.box === box) {
      card.classList.add('again');
      old.card.replaceWith(card);
    } else {
      if (open) old.close();
      box.prepend(card);
    }
    if (box === stack) layout();
    if (!place.host) ui.mount(css).append(stack);
    countDown();
  }

  return { show };
})();
