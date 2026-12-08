// F27 새 메일 알림 카드: 요약 팝업의 Shadow DOM(content/popup.js)과 스타일(popup.css)을 함께 쓴다.
// 웹페이지에는 서비스 워커가 필요할 때 넣고, 새 탭과 사이드 패널은 처음부터 불러온다.
globalThis.VisorMailCard ??= (() => {
  const CLOSE_MS = 8000;
  const MAX_LINES = 3;
  const ui = globalThis.VisorPopup;

  let card = null;
  let timer;

  function node(tag, className, text = '') {
    const n = document.createElement(tag);
    n.className = className;
    n.textContent = text;
    return n;
  }

  function close() {
    clearTimeout(timer);
    card?.remove();
    card = null;
  }

  function countDown() {
    clearTimeout(timer);
    timer = setTimeout(close, CLOSE_MS);
  }

  // mail: { account, count, items: [{ from, subject }], time }. 한 통이 아니거나 내용을 읽지 못했으면 수를 앞세운다.
  function show(css, { account, count, items, time }) {
    const root = ui.mount(css);
    close();
    card = node('div', 'mail');
    card.setAttribute('role', 'status');
    const head = node('div', 'mail-head', 'INCOMING MAIL');
    head.append(node('span', 'hint', time));
    card.append(head);
    if (count === 1 && items.length) card.append(node('strong', '', items[0].from), node('p', '', items[0].subject));
    else {
      card.append(node('strong', '', `새 메일 ${count}통`));
      card.append(...items.slice(0, MAX_LINES).map((i) => node('p', 'hint', `${i.from} · ${i.subject}`)));
    }
    const actions = node('div', 'actions');
    const open = () => {
      ui.send('openMail', { account });
      close();
    };
    actions.append(ui.action('열기', open), ui.action('닫기', close));
    card.append(actions);
    card.addEventListener('mouseenter', () => clearTimeout(timer)); // 마우스를 올려 두면 닫지 않는다
    card.addEventListener('mouseleave', countDown);
    root.append(card);
    countDown();
  }

  return { show };
})();
