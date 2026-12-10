// 영어 드래그 바로 번역 카드: content/select-summary.js가 영어 비율이 높은 선택에서 부른다. 0.4초 뒤 서비스 워커(js/quick-translate.js)에 묻는다.
// 단어(1~3단어, 30자 이하)는 뜻·품사·[▶ 발음]·[☆ 저장], 문장(500자 이하)은 원문·번역·핵심 단어 최대 5개(각 [☆ 저장]). 자동으로 읽지 않는다.
globalThis.VisorQuick = (() => {
  const WAIT_MS = 400;
  const MAX_SENTENCE = 500;
  const ENGLISH_RATIO = 0.8; // 글자 중 영어 알파벳 비율
  const GAP = 6; // 버튼 줄과 띄울 거리
  const tts = globalThis.VisorVoice; // js/voice.js
  const ui = globalThis.VisorPopup;

  let card = null;
  let timer;
  let turn = 0; // 선택이 바뀌면 올라가, 늦게 온 답을 버린다
  let asking = false;

  const count = (text, pattern) => text.match(pattern)?.length ?? 0;

  function isEnglish(text) {
    const letters = count(text, /\p{L}/gu);
    const latin = count(text, /[A-Za-z]/g);
    return latin >= 2 && latin >= letters * ENGLISH_RATIO;
  }

  // 자동 번역할 글인지: 'word' | 'sentence' | '' (500자를 넘으면 버튼 줄의 [번역]으로)
  function kindOf(text, word) {
    if (!isEnglish(text)) return '';
    if (word) return 'word';
    return text.length <= MAX_SENTENCE ? 'sentence' : '';
  }

  function node(tag, className, text = '') {
    const n = document.createElement(tag);
    n.className = className;
    n.textContent = text;
    return n;
  }

  function saveButton(word, url) {
    const b = ui.action('☆ 저장', async () => {
      b.disabled = true;
      const res = await ui.send('saveWord', { word, url });
      b.textContent = res?.ok ? '★ 저장됨' : '다시 시도';
      b.disabled = Boolean(res?.ok);
    });
    b.setAttribute('aria-label', `${word.word} 단어장에 저장`);
    return b;
  }

  function wordRow(word, url, { speak = false } = {}) {
    const row = node('div', 'word');
    row.append(node('strong', '', word.word), node('span', 'hint', word.pos), node('span', 'meaning', word.meaning));
    if (speak) row.append(ui.action('▶ 발음', () => tts.play(word.word, tts.english())));
    row.append(saveButton(word, url));
    return row;
  }

  // 버튼 줄 아래(자리가 없으면 위)에 둔다. 버튼 줄과 겹치지 않게.
  function place(bar) {
    const { left, top, bottom } = bar.getBoundingClientRect();
    const height = card.offsetHeight;
    const below = bottom + GAP + height <= innerHeight;
    ui.place(card, left, below ? bottom + GAP : Math.max(top - GAP - height, 0));
  }

  function show(root, bar, nodes) {
    if (!card) {
      card = node('div', 'popup quick');
      card.setAttribute('role', 'dialog');
      card.addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault()); // 선택이 풀리지 않게
    }
    const close = ui.action('✕', stop);
    close.className = 'quick-close';
    close.setAttribute('aria-label', '번역 닫기');
    card.replaceChildren(node('div', 'head', 'VISOR 바로 번역'), close, ...nodes);
    if (!card.isConnected) root.append(card);
    card.hidden = false;
    place(bar);
  }

  function render(root, bar, text, url, { kind, data }) {
    if (kind === 'word') {
      const [word] = data.words ?? [];
      if (!word) return stop();
      return show(root, bar, [wordRow(word, url, { speak: true })]);
    }
    const nodes = [node('p', 'quick-source', text), node('p', 'translation', data.translation)];
    for (const word of (data.words ?? []).slice(0, 5)) nodes.push(wordRow(word, url));
    show(root, bar, nodes);
  }

  // text: 고른 글, word: 1~3단어인지. 영어가 아니거나 500자를 넘으면 아무것도 하지 않는다.
  function start(text, { root, bar, url, word }) {
    stop();
    const kind = kindOf(text, word);
    if (!kind) return;
    const id = turn;
    timer = setTimeout(async () => {
      asking = true;
      const res = await ui.send('quickTranslate', { text, url, word: kind === 'word' });
      if (id !== turn) return; // 그사이 선택이 바뀌었다
      asking = false;
      if (res?.ok && res.data) render(root, bar, text, url, res.data);
    }, WAIT_MS);
  }

  // 선택이 바뀌거나 풀리면 카드를 닫고, 기다리는 Gemini 요청도 끊는다.
  function stop() {
    turn++;
    clearTimeout(timer);
    if (asking) ui.send('quickTranslate', { text: '' });
    asking = false;
    if (card) card.hidden = true;
  }

  return { start, stop, isEnglish };
})();
