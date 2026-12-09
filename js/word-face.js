// F32 오른쪽 면 단어장: F23에서 저장한 단어를 뒤집는 카드로 보여 준다.
import { onChange } from './storage.js';
import { findWords } from './words.js';
import { onReading, readLabel, wordButton } from './reader.js';
import { trashButton } from './vault-delete.js';
import { el } from './utils.js';

const face = document.querySelector('#word-face');
const search = face.querySelector('[type=search]');
const sort = face.querySelector('select');
const list = face.querySelector('ul');
const count = face.querySelector('h2 small');

let words = []; // 최신순
const flipped = new Set(); // 뜻을 펼친 단어

function card(item) {
  const { word, meaning, pos, source, saved } = item;
  const front = el('button', { type: 'button', className: 'word-front', textContent: word, title: '눌러서 뜻 보기' });
  const info = el('span', { className: 'hint', textContent: saved });
  if (/^https?:/.test(source)) {
    info.append(' · ', el('a', { href: source, target: '_blank', rel: 'noopener noreferrer', textContent: new URL(source).hostname }));
  }
  const close = el(
    'button',
    { type: 'button', className: 'word-close', title: '눌러서 단어 보기' },
    el('strong', { textContent: word }),
    pos ? ` (${pos})` : '',
    el('span', { textContent: meaning }),
  );
  const back = el('div', { className: 'word-back' }, close, info);
  const node = el('li', { className: 'word-card' }, front, back, el('div', { className: 'word-tools' }, wordButton(word), trashButton('words', item)));

  const render = () => {
    const open = flipped.has(word);
    node.classList.toggle('flipped', open);
    front.inert = open;
    back.inert = !open;
  };
  const flip = () => {
    if (!flipped.delete(word)) flipped.add(word);
    render();
    (flipped.has(word) ? close : front).focus({ preventScroll: true });
  };
  front.addEventListener('click', flip);
  back.addEventListener('click', (e) => !e.target.closest('a') && flip());
  render();
  return node;
}

function draw() {
  const text = search.value.trim().toLowerCase();
  const found = words.filter((w) => [w.word, w.meaning].some((t) => t.toLowerCase().includes(text)));
  if (sort.value === 'name') found.sort((a, b) => a.word.localeCompare(b.word, 'ko'));
  count.textContent = String(words.length);
  const empty = words.length ? '찾는 단어가 없어요.' : '아직 단어가 없어요. 번역 결과의 [☆ 저장]을 누르면 여기에 모여요.';
  list.replaceChildren(...(found.length ? found.map(card) : [el('li', { className: 'hint', textContent: empty })]));
}

// 처음 돌릴 때 목록을 읽는 함수를 돌려준다.
export function initWordFace() {
  let ready = false;
  return async () => {
    if (ready) return;
    ready = true;
    search.addEventListener('input', draw);
    sort.addEventListener('change', draw);
    onReading(() => {
      for (const button of list.querySelectorAll('.read')) button.textContent = readLabel(button.dataset.key);
    });
    // 단어장은 설정 안에 있어, 다른 설정이 바뀔 때는 다시 그리지 않는다.
    onChange('settings', (now, before) => {
      if (JSON.stringify(now.words) === JSON.stringify(before.words)) return;
      words = now.words.toReversed();
      draw();
    });
    words = await findWords();
    draw();
  };
}
