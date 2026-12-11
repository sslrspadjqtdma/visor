// INBOX 페이지: 새 탭 HUD 아래에 붙은 세로 페이지. 폰과 주고받은 것(받은 것·보낸 것, 최근 30일)을 보고 골라서 이 PC에 저장한다.
// Alt+↓·오른쪽 세로 점으로 열면 HUD가 rotateX(25°)로 뒤로 누우며 물러나고 INBOX가 아래에서 rotateX(-25°) → 0으로 일어선다(0.45초, 전환 중 스캔선 1회).
// Alt+↑·Esc·[HUD로 돌아가기]로 돌아온다. 움직임 줄이기·홀로그램 끔이면 페이드(3D 카드 넘김과 같은 규칙). 좌우 면(단어장·세션·메모장)을 보고 있거나 도는 중에는 Alt+↓를 무시한다.
// 자료는 js/phone-box.js(Workers /box·텔레그램 getFile). 미리보기 그림은 이 화면의 메모리에만 둔다.
import { hideBox, listBox, pcId, saveItems, thumbUrl } from './phone-box.js';
import { el } from './utils.js';

const PAGE_MS = 450;
const KIND_LABELS = { file: '파일', image: '이미지', summary: '요약본', link: '링크' };

const root = document.documentElement;
const stage = document.querySelector('#stage');
const face = document.querySelector('#inbox-face');
const pageDots = [...document.querySelectorAll('#page-dots button')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let opened = false;
let timer = 0;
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

const hasDialog = () => Boolean(document.querySelector('dialog[open]'));
const onlyAlt = (e) => e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;
// 카드 넘김(card-flip.js)이 앞면(HUD)에 멈춰 있을 때만 연다. 보이는 면은 inert가 아닌 면이다.
const onFront = () => !root.classList.contains('turning') && [...stage.children].find((n) => !n.inert)?.dataset.at === '0';

function say(message, error = false) {
  note.textContent = message;
  note.className = `inbox-note ${error ? 'error-text' : 'hint'}`;
  note.hidden = !message;
}

// ── 페이지 넘기기 ── 위치는 css/card-flip.css의 클래스(inbox-open·inbox-moving·inbox-fade)가 정한다.
function move(open) {
  if (open === opened) return;
  opened = open;
  stage.inert = open;
  face.inert = !open;
  face.hidden = false;
  clearTimeout(timer);
  root.classList.toggle('inbox-fade', reduced.matches || root.dataset.holo === 'off');
  root.classList.add('inbox-moving'); // 전환 중 스캔선 1회
  void face.offsetHeight; // 숨김을 푼 자리에서 움직이기 시작하게
  root.classList.toggle('inbox-open', open);
  for (const dot of pageDots) dot.setAttribute('aria-current', String((dot.dataset.page === 'inbox') === open));
  timer = setTimeout(() => {
    root.classList.remove('inbox-moving');
    face.hidden = !opened;
  }, PAGE_MS);
  if (open) {
    face.focus({ preventScroll: true });
    load();
  } else document.querySelector('#search-input')?.focus({ preventScroll: true });
}

export const openInbox = () => onFront() && move(true);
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

// ── 키보드 ── 카드 넘김(card-flip.js)보다 먼저 받는다.
function onKey(e) {
  if (e.isComposing || hasDialog()) return;
  if (onlyAlt(e) && e.key === 'ArrowDown' && !opened) {
    if (!onFront()) return; // 단어장·세션·메모장에서는 3D 화면이 받는다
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
  } else if (opened && onlyAlt(e) && /^Digit[1-9]$/.test(e.code) && e.code !== 'Digit4') closeInbox(); // 커맨드 덱 결과는 앞면에 나온다(Alt+4는 INBOX)
}

export function initInboxFace() {
  face.inert = true;
  addEventListener('keydown', onKey, true);
  for (const dot of pageDots) dot.addEventListener('click', () => (dot.dataset.page === 'inbox' ? openInbox() : closeInbox()));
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
