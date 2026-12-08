// F27·F28 알림 카드: 요약 팝업의 Shadow DOM(content/popup.js)과 스타일(popup.css)을 함께 쓴다.
// 웹페이지에는 서비스 워커(js/hud-alert.js)가 필요할 때 넣고, 새 탭과 사이드 패널은 처음부터 불러온다.
globalThis.VisorMailCard ??= (() => {
  const CLOSE_MS = 8000;
  const MAX_CARDS = 4;
  const ui = globalThis.VisorPopup;

  function node(tag, className, text = '') {
    const n = document.createElement(tag);
    n.className = className;
    n.textContent = text;
    return n;
  }

  const stack = node('div', 'cards'); // 새 카드가 위에 쌓인다

  // sticky면 저절로 닫지 않는다.
  function show(css, { title, time, heading, lines, buttons, failed, sticky }) {
    const card = node('div', failed ? 'mail failed' : 'mail');
    card.setAttribute('role', failed ? 'alert' : 'status');
    const head = node('div', 'mail-head', title);
    head.append(node('span', 'hint', time));
    const message = node('p', 'hint');

    let timer;
    const close = () => {
      clearTimeout(timer);
      card.remove();
    };
    const countDown = () => {
      clearTimeout(timer);
      if (!sticky) timer = setTimeout(close, CLOSE_MS);
    };
    const run = ({ label, type, data }) =>
      ui.action(label, async () => {
        const res = await ui.send(type, data);
        if (res?.ok) close();
        else message.textContent = res?.message ?? '요청을 처리하지 못했어요.';
      });

    const actions = node('div', 'actions');
    actions.append(...buttons.map(run), ui.action('닫기', close));
    card.append(head, node('strong', '', heading), ...lines.map((line) => node('p', '', line)), message, actions);
    card.addEventListener('mouseenter', () => clearTimeout(timer)); // 마우스를 올려 두면 닫지 않는다
    card.addEventListener('mouseleave', countDown);

    stack.prepend(card);
    while (stack.children.length > MAX_CARDS) stack.lastChild.remove();
    ui.mount(css).append(stack);
    countDown();
  }

  return { show };
})();
