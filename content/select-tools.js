// 드래그 선택 도구: 선택을 문장·문단·본문 전체로 넓힌다. content/select-summary.js의 [문장][문단][전체]가 쓴다.
// 넓힌 Range를 돌려주고, 페이지 선택을 바꾸는 것은 부르는 쪽이 한다. 본문 전체는 메뉴·광고를 뺀 글(text)도 함께 준다.
globalThis.VisorSelect = (() => {
  const PARAGRAPH = 'p, li, blockquote, td, th, dd, dt, pre, figcaption, h1, h2, h3, h4, h5, h6';
  const MAIN = 'article, main, [role="main"], [itemprop="articleBody"], #content, #main-content, .post-content, .entry-content, .article-body';
  // 본문에서 뺄 곳: 메뉴·머리말·꼬리말·옆 칸·광고·댓글·공유 버튼
  const NOISE = [
    'nav, header, footer, aside, form, button, script, style, noscript, iframe, svg',
    '[role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [aria-hidden="true"]',
    '[class~="ad"], [class~="ads"], [class*="advert"], [class*="ad-slot"], [class*="ad-container"], [class*="adsbygoogle"], [id^="ad-"], [id^="ads-"], [id*="google_ads"], [class*="banner"], [class*="sponsor"], [class*="promo"]',
    '[class*="comment"], [class*="share"], [class*="related"], [class*="recommend"], [class*="sidebar"], [class*="menu"]',
  ].join(', ');
  const MIN_PARAGRAPH = 25; // 본문 추정에서 셀 문단의 최소 글자 수

  const elementOf = (node) => (node instanceof Element ? node : node?.parentElement);

  // 가장 가까운 블록 요소(인라인이 아닌 것). 없으면 body
  function blockOf(node) {
    for (let el = elementOf(node); el && el !== document.body; el = el.parentElement) {
      if (!getComputedStyle(el).display.startsWith('inline')) return el;
    }
    return document.body;
  }

  // 요소 안 글자 위치 → (텍스트 노드, 오프셋). Range.toString()과 같은 방식(텍스트 노드를 이어 붙임)으로 센다.
  function pointAt(root, offset) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (offset <= node.data.length) return [node, offset];
      offset -= node.data.length;
      last = node;
    }
    return last ? [last, last.data.length] : [root, root.childNodes.length];
  }

  // 요소 처음부터 (node, offset)까지의 글자 수
  function offsetIn(root, node, offset) {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setEnd(node, offset);
    return r.toString().length;
  }

  function segmenter() {
    const lang = document.documentElement.lang || navigator.language || 'ko';
    try {
      return new Intl.Segmenter(lang, { granularity: 'sentence' });
    } catch {
      return new Intl.Segmenter(undefined, { granularity: 'sentence' });
    }
  }

  // (node, offset)이 걸친 문장의 [시작, 끝] 글자 위치(블록 안)
  function sentenceAround(block, node, offset, atEnd) {
    const text = rangeText(block);
    let at = offsetIn(block, node, offset);
    if (atEnd && at > 0) at--; // 끝 위치는 앞 글자가 속한 문장
    for (const { index, segment } of segmenter().segment(text)) {
      if (at < index + segment.length) return [index, index + segment.trimEnd().length];
    }
    return [text.length, text.length];
  }

  function rangeText(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.toString();
  }

  // 선택이 걸친 문장 전체까지
  function sentence(range) {
    const startBlock = blockOf(range.startContainer);
    const endBlock = blockOf(range.endContainer);
    const [start] = sentenceAround(startBlock, range.startContainer, range.startOffset, false);
    const [, end] = sentenceAround(endBlock, range.endContainer, range.endOffset, true);
    const wide = document.createRange();
    wide.setStart(...pointAt(startBlock, start));
    wide.setEnd(...pointAt(endBlock, end));
    return { range: wide };
  }

  // 가장 가까운 문단 블록(p·li·blockquote·td·h1~h6). 없으면 가장 가까운 블록 요소
  function paragraph(range) {
    const first = elementOf(range.startContainer)?.closest(PARAGRAPH) ?? blockOf(range.startContainer);
    const last = elementOf(range.endContainer)?.closest(PARAGRAPH) ?? blockOf(range.endContainer);
    const wide = document.createRange();
    wide.setStart(...pointAt(first, 0));
    wide.setEnd(...pointAt(last, rangeText(last).length));
    return { range: wide };
  }

  // Readability 방식 추정: 글이 긴 문단이 많이 모인 요소에 점수를 준다. 부모는 그대로, 조부모는 절반.
  function guessMain() {
    const scores = new Map();
    for (const p of document.querySelectorAll('p, pre, td, blockquote')) {
      if (p.closest(NOISE)) continue;
      const text = p.textContent.trim();
      if (text.length < MIN_PARAGRAPH) continue;
      const score = 1 + text.split(/[,，、]/).length + Math.min(Math.floor(text.length / 100), 3);
      const parent = p.parentElement;
      const grand = parent?.parentElement;
      if (parent) scores.set(parent, (scores.get(parent) ?? 0) + score);
      if (grand) scores.set(grand, (scores.get(grand) ?? 0) + score / 2);
    }
    let best = null;
    let top = 0;
    for (const [el, score] of scores) {
      if (score > top && el !== document.body && el !== document.documentElement) [best, top] = [el, score];
    }
    return best;
  }

  // 본문 영역: 선택을 품은 article·main 등, 없으면 글이 가장 긴 것, 그래도 없으면 추정
  function mainArea(range) {
    const node = elementOf(range.commonAncestorContainer);
    const around = node?.closest(MAIN);
    if (around) return around;
    const all = [...document.querySelectorAll(MAIN)].filter((el) => !el.closest(NOISE));
    const longest = all.sort((a, b) => b.textContent.length - a.textContent.length)[0];
    return longest ?? guessMain() ?? blockOf(range.commonAncestorContainer);
  }

  // 메뉴·광고를 뺀 글. 줄바꿈은 블록마다 하나로 줄인다.
  // 페이지를 건드리지 않고 원래 요소를 훑는다. 안 보이는 것도 뺀다.
  function cleanText(area) {
    const parts = [];
    const walk = (el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) parts.push(node.data.replace(/\s+/g, ' '));
        else if (node instanceof Element && !node.matches(NOISE)) {
          const style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const block = !style.display.startsWith('inline');
          if (block || node.tagName === 'BR') parts.push('\n');
          walk(node);
          if (block) parts.push('\n');
        }
      }
    };
    walk(area);
    return parts.join('').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function whole(range) {
    const area = mainArea(range);
    const wide = document.createRange();
    wide.selectNodeContents(area);
    return { range: wide, text: cleanText(area) };
  }

  return { sentence, paragraph, whole };
})();
