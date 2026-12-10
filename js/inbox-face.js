// INBOX 면: 새 탭 3D 화면의 아래 면. 폰과 주고받은 것(받은 것·보낸 것, 최근 30일)을 보고 골라서 이 PC에 저장한다.
// Alt+↓로 열고 Alt+↑·Esc로 닫는다. 지금 보는 면이 위로 넘어가고 아래 면이 올라온다(rotateX). 움직임 줄이기·홀로그램 끔이면 미끄러진다.
// 자료는 js/phone-box.js(Workers /box·텔레그램 getFile). 미리보기 그림은 이 화면의 메모리에만 둔다.
import { hideBox, listBox, pcId, saveItems, thumbUrl } from './phone-box.js';
import { el } from './utils.js';

const TURN_MS = 550;
const SLIDE_MS = 260;
const KIND_LABELS = { file: '파일', image: '이미지', summary: '요약본', link: '링크' };

const root = document.documentElement;
const stage = document.querySelector('#stage');
const face = document.querySelector('#inbox-face');
const opener = document.querySelector('#inbox-open');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let shown = 0; // 0 닫힘 ~ 1 열림
let opened = false;
let frame = 0;
let box = 'in';
let kind = '';
let items = [];
let mine = '';
const picked = new Set();

const list = face.querySelector('.inbox-list');
const note = face.querySelector('.inbox-note');
const all = face.querySelector('.inbox-all');
const saveButton = face.querySelector('.inbox-save');
const hideButton = face.querySelector('.inbox-hide');
const count = face.querySelector('h2 small');

const isFlat = () => reduced.matches || root.dataset.holo === 'off';
const hasDialog = () => Boolean(document.querySelector('dialog[open]'));
const onlyAlt = (e) => e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;

function say(message, error = false) {
  note.textContent = message;
  note.className = `inbox-note ${error ? 'error-text' : 'hint'}`;
  note.hidden = !message;
}

// ── 그리기 ──

function apply(t) {
  if (isFlat()) {
    stage.style.transform = `translateY(${-t * 100}%)`;
    face.style.transform = `translateY(${(1 - t) * 100}%)`;
    return;
  }
  const half = window.innerHeight / 2;
  const depth = Math.round(window.innerHeight * 1.4);
  const back = half + half * 0.36 * Math.sin(t * Math.PI); // 모서리가 화면 밖으로 튀어나오지 않게 물러난다
  stage.style.transform = `perspective(${depth}px) translateZ(${-back}px) rotateX(${t * 90}deg) translateZ(${half}px)`;
  face.style.transform = `perspective(${depth}px) translateZ(${-back}px) rotateX(${t * 90 - 90}deg) translateZ(${half}px)`;
}

function settle() {
  stage.style.transform = face.style.transform = '';
  stage.style.visibility = opened ? 'hidden' : '';
  face.hidden = !opened;
  root.classList.remove('inbox-turning');
}

function move(open) {
  if (open === opened && !frame) return;
  opened = open;
  stage.inert = open;
  face.inert = !open;
  root.classList.toggle('inbox-open', open);
  root.classList.add('inbox-turning');
  face.hidden = false;
  stage.style.visibility = '';
  cancelAnimationFrame(frame);
  const from = shown;
  const to = open ? 1 : 0;
  const time = (isFlat() ? SLIDE_MS : TURN_MS) * Math.abs(to - from);
  let start;
  const step = (now) => {
    start ??= now;
    const t = time ? Math.min(1, (now - start) / time) : 1;
    shown = from + (to - from) * (1 - (1 - t) ** 3);
    apply(shown);
    if (t < 1) frame = requestAnimationFrame(step);
    else {
      frame = 0;
      settle();
    }
  };
  frame = requestAnimationFrame(step);
  if (open) {
    face.focus({ preventScroll: true });
    load();
  } else document.querySelector('#search-input')?.focus({ preventScroll: true });
}

export const openInbox = () => move(true);
export const closeInbox = () => move(false);

// ── 목록 ──

const clock = (at) => new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function sizeText(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes}B`;
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), 3);
  return `${(bytes / 1024 ** unit).toFixed(1)}${['', 'KB', 'MB', 'GB'][unit]}`;
}

const visible = () => items.filter((i) => !kind || i.kind === kind);

// 그림 줄이 화면에 들어올 때 미리보기를 받는다.
const lazy = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    lazy.unobserve(target);
    thumbUrl(target.dataset.file).then(
      (url) => (target.src = url),
      () => target.classList.add('broken'),
    );
  }
});

function row(item) {
  const check = el('input', { type: 'checkbox', checked: picked.has(item.id), 'aria-label': `${item.title || item.url} 고르기` });
  check.addEventListener('change', () => {
    check.checked ? picked.add(item.id) : picked.delete(item.id);
    renderTools();
  });
  const thumb = item.kind === 'image' && item.fileId ? el('img', { className: 'inbox-thumb', alt: '' }) : el('span', { className: 'inbox-thumb kind', textContent: KIND_LABELS[item.kind] ?? '' });
  if (thumb.localName === 'img') {
    thumb.dataset.file = item.fileId;
    lazy.observe(thumb);
  }
  const saved = item.savedBy.includes(mine) ? '이 PC에 저장함' : item.savedBy.length ? '다른 PC에 저장함' : '';
  const meta = [KIND_LABELS[item.kind], clock(item.at), sizeText(item.size), saved].filter(Boolean).join(' · ');
  const extra = item.kind === 'link' ? item.url : item.body;
  return el(
    'li',
    { className: saved === '이 PC에 저장함' ? 'saved' : '' },
    el('label', {}, check, thumb, el('span', { className: 'inbox-text' }, el('strong', { textContent: item.title || item.url || '(제목 없음)' }), extra ? el('span', { className: 'inbox-extra', textContent: extra.split(/\r?\n/).find((l) => l.trim()) ?? '' }) : '', el('span', { className: 'hint', textContent: meta }))),
  );
}

function renderTools() {
  const shownItems = visible();
  const chosen = shownItems.filter((i) => picked.has(i.id));
  all.checked = shownItems.length > 0 && chosen.length === shownItems.length;
  all.indeterminate = chosen.length > 0 && chosen.length < shownItems.length;
  saveButton.disabled = hideButton.disabled = !chosen.length;
  saveButton.textContent = chosen.length ? `선택 항목 이 PC에 저장 (${chosen.length})` : '선택 항목 이 PC에 저장';
}

function render() {
  const shownItems = visible();
  for (const id of [...picked]) if (!shownItems.some((i) => i.id === id)) picked.delete(id); // 걸러 낸 줄은 고르지 않은 것으로
  count.textContent = items.length ? String(items.length) : '';
  list.replaceChildren(...(shownItems.length ? shownItems.map(row) : [el('li', { className: 'hint empty', textContent: box === 'in' ? '최근 30일 동안 폰에서 받은 것이 없어요.' : '최근 30일 동안 폰으로 보낸 것이 없어요.' })]));
  renderTools();
}

let loading = 0;
async function load() {
  const turn = ++loading;
  say('불러오는 중…');
  try {
    mine ||= await pcId();
    const next = await listBox(box);
    if (turn !== loading) return;
    items = next;
    say('');
  } catch (e) {
    if (turn !== loading) return;
    items = [];
    say(e.kind ? e.message : 'INBOX를 불러오지 못했어요.', true);
  }
  render();
}

function chosenItems() {
  return visible().filter((i) => picked.has(i.id));
}

async function saveChosen() {
  const chosen = chosenItems();
  if (!chosen.length) return;
  saveButton.disabled = true;
  say(`${chosen.length}개 저장하는 중…`);
  try {
    const { saved, failed } = await saveItems(box, chosen);
    picked.clear();
    await load();
    say(failed.length ? `${saved}개 저장, ${failed.length}개 실패: ${failed.slice(0, 3).join(' / ')}` : `${saved}개를 이 PC에 저장했어요. 파일은 다운로드 폴더 VISOR/phone/, 링크는 북마크 'VISOR 세션/폰과 주고받음'에 있어요.`, failed.length > 0);
  } catch (e) {
    say(e.kind ? e.message : '저장하지 못했어요.', true);
    renderTools();
  }
}

async function hideChosen() {
  const chosen = chosenItems();
  if (!chosen.length) return;
  hideButton.disabled = true;
  try {
    await hideBox(box, chosen.map((i) => i.id));
    picked.clear();
    await load();
    say(`${chosen.length}개를 목록에서 지웠어요. 저장한 파일은 그대로예요.`);
  } catch (e) {
    say(e.kind ? e.message : '지우지 못했어요.', true);
    renderTools();
  }
}

function pickTab(next) {
  box = next;
  picked.clear();
  for (const tab of face.querySelectorAll('[data-box]')) tab.setAttribute('aria-selected', String(tab.dataset.box === box));
  items = [];
  render();
  load();
}

function pickKind(next) {
  kind = next;
  for (const b of face.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  render();
}

// ── 키보드 ── 3D 화면(cube.js)보다 먼저 받는다.
function onKey(e) {
  if (e.isComposing || hasDialog()) return;
  if (onlyAlt(e) && e.key === 'ArrowDown' && !opened) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) openInbox();
  } else if (opened && ((onlyAlt(e) && e.key === 'ArrowUp') || (e.key === 'Escape' && !e.defaultPrevented))) {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeInbox();
  } else if (opened && onlyAlt(e) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault(); // 열려 있는 동안 뒤의 면을 돌리지 않는다
    e.stopImmediatePropagation();
  } else if (opened && onlyAlt(e) && /^Digit[1-7]$/.test(e.code)) closeInbox(); // 커맨드 덱 결과는 앞면에 나온다
}

export function initInboxFace() {
  face.inert = true;
  addEventListener('keydown', onKey, true);
  addEventListener('resize', () => frame && apply(shown));
  opener?.addEventListener('click', openInbox);
  face.querySelector('.inbox-close').addEventListener('click', closeInbox);
  for (const tab of face.querySelectorAll('[data-box]')) tab.addEventListener('click', () => pickTab(tab.dataset.box));
  for (const b of face.querySelectorAll('[data-kind]')) b.addEventListener('click', () => pickKind(b.dataset.kind));
  all.addEventListener('change', () => {
    for (const i of visible()) all.checked ? picked.add(i.id) : picked.delete(i.id);
    render();
  });
  saveButton.addEventListener('click', saveChosen);
  hideButton.addEventListener('click', hideChosen);
  // 알림 카드의 [INBOX에서 보기]가 연 새 탭
  if (location.hash === '#inbox') {
    history.replaceState(null, '', location.pathname);
    openInbox();
  }
}
