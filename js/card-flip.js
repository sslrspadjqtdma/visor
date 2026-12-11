// F32 3D 카드 넘김(커버플로우): [메모장][HUD][단어장][세션]이 고리처럼 이어진 카드를 좌우로 넘겨 본다. 모양은 css/card-flip.css 한 파일에 있다.
// 정육면체 회전은 v4.1에서 없앴다. 빈 배경을 왼쪽 버튼으로 10px 넘게 가로로 끌면 넘기고, 세로로 끌면 INBOX(js/inbox-face.js)를 열고 닫는다.
// 지금 카드는 정면(translateZ 0), 양옆 카드는 rotateY ±35°·translateZ -200px·opacity 0.45로 비스듬히 뒤에, 나머지는 숨긴다.
// 멈춰 있을 때는 변형을 모두 떼어 지금 카드만 평평하게 보여 주고(화면을 꽉 채우는 카드라 양옆은 가려진다), 넘기는 동안에만 카드를 늘어놓는다.
// 움직임 줄이기·홀로그램 끔이면 페이드. 세로의 INBOX 페이지는 js/inbox-face.js.
import { initMemoFace } from './memo-face.js';
import { initGroupSave } from './group-save.js';
import { initRecentClosed } from './recent-closed.js';
import { initSessionCards } from './session-cards.js';
import { initWordFace } from './word-face.js';
import { closeInbox, openInbox } from './inbox-face.js';

const TURN_MS = 450;
const FADE_MS = 450;
const SIDE_ANGLE = 35; // 양옆 카드의 기울기(도)
const SIDE_DEPTH = 200; // 양옆 카드가 물러나는 깊이(px)
const SIDE_OPACITY = 0.45;
const SIDE_SHIFT = 0.62; // 양옆 카드의 가운데가 화면 너비의 이만큼 옆에
const DRAG_PX = 10; // 빈 배경에서 이보다 더 끌어야 넘기기 시작한다. 덜 움직이면 보통 클릭
const DRAG_WIDTH = 0.6; // 화면 너비의 이만큼 끌면 한 장 넘어간다
const PAGE_PX = 60; // 세로로 이만큼 끌고 떼면 INBOX를 열고(위로) 닫는다(아래로)
const SWIPE_PX = 60;
const SWIPE_REST_MS = 200; // 스와이프의 관성이 이만큼 멎어야 다음 스와이프로 본다
const NAMES = ['HUD', '단어장', '세션', '메모장']; // 오른쪽으로 도는 순서. newtab.html의 data-at과 같다

// 빈 배경이 아닌 곳. 여기서 누르면 끌어도 넘기지 않는다(클릭·글자 선택 그대로). 글자는 onText가 따로 본다.
const NOT_BACKGROUND =
  '.panel, .bar, .orbit-panel, button, a, input, textarea, select, label, img, video, [contenteditable], [draggable="true"], dialog, [role="dialog"]';

const root = document.documentElement;
const stage = document.querySelector('#stage');
const faces = [...stage.children].map((node) => ({ node, at: Number(node.dataset.at) }));
const handles = { '-1': document.querySelector('#turn-left'), 1: document.querySelector('#turn-right') };
const dots = [...document.querySelectorAll('#face-dots button')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let pos = 0; // 지금 각도. 오른쪽으로 한 면 돌 때마다 1씩 커지고, 한 바퀴를 넘어도 이어진다
let target = 0; // 도착할 각도(정수)
let frame = 0;
let drag = null; // 왼쪽 버튼 끌기 { id, x, y, from, mode: null | 'turn' | 'page' | 'none' }
let blockClick = false;

const faceAt = (n) => ((n % 4) + 4) % 4; // 그 각도에서 보이는 면
const distance = (at, from) => faceAt(at - from + 2) - 2; // 가까운 쪽으로 잰 거리. -2 이상 2 미만
const isFlat = () => reduced.matches || root.dataset.holo === 'off';
// 대화 상자나 INBOX 페이지(js/inbox-face.js)가 떠 있으면 돌리지 않는다(키·끌기·스와이프 모두).
const dialogOpen = () => Boolean(document.querySelector('dialog[open]'));
const inboxOpen = () => root.classList.contains('inbox-open');
const hasDialog = () => dialogOpen() || inboxOpen();
const inboxFace = document.querySelector('#inbox-face');

// ── 그리기 ──

// away: 지금 위치에서 그 카드까지(-2 이상 2 미만). 0이면 정면, ±1이면 양옆, 그 너머는 옆으로 빠지며 사라진다.
function draw() {
  const width = stage.clientWidth;
  const flat = isFlat();
  stage.style.perspective = flat ? '' : `${Math.round(width * 1.2)}px`;
  for (const { node, at } of faces) {
    const away = distance(at, pos);
    const near = Math.min(1, Math.abs(away)); // 정면 0 → 옆 1
    const beyond = Math.max(0, Math.abs(away) - 1); // 옆 0 → 뒤 1
    const arriving = at === faceAt(target); // 도착할 카드를 숨기면 초점을 잃는다
    if (flat) {
      node.style.transform = '';
      node.style.opacity = String(Math.max(0, 1 - Math.abs(away)));
      node.style.visibility = Math.abs(away) < 1 || arriving ? 'visible' : 'hidden';
      continue;
    }
    node.style.transform = `translateX(${away * width * SIDE_SHIFT}px) translateZ(${-SIDE_DEPTH * near}px) rotateY(${-Math.sign(away) * SIDE_ANGLE * near}deg)`;
    node.style.opacity = String(beyond ? SIDE_OPACITY * (1 - beyond) : 1 - (1 - SIDE_OPACITY) * near);
    node.style.visibility = beyond < 0.95 || arriving ? 'visible' : 'hidden';
    node.style.zIndex = String(10 - Math.round(Math.abs(away) * 3)); // 앞의 카드가 언제나 위에. 겹쳐도 뒤 카드가 앞을 덮지 않게
  }
}

function startTurn() {
  cancelAnimationFrame(frame);
  root.classList.add('turning');
  root.classList.toggle('turning-3d', !isFlat());
  for (const face of faces) face.prepare?.();
}

function endTurn() {
  pos = target;
  root.classList.remove('turning', 'turning-3d');
  stage.style.perspective = '';
  for (const { node, at } of faces) {
    node.style.transform = node.style.opacity = node.style.zIndex = '';
    node.style.visibility = at === faceAt(pos) ? 'visible' : 'hidden';
  }
}

// 보는 면만 쓸 수 있게 하고, 손잡이와 점을 맞춘다.
function select(next) {
  const changed = faceAt(next) !== faceAt(target);
  target = next;
  for (const { node, at } of faces) node.inert = at !== faceAt(target);
  for (const [step, handle] of Object.entries(handles)) {
    const to = faceAt(target + Number(step));
    handle.title = `${NAMES[to]} (Alt+${step < 0 ? '←' : '→'})`;
    handle.setAttribute('aria-label', `${NAMES[to]} 보기`);
  }
  for (const dot of dots) dot.setAttribute('aria-current', String(Number(dot.dataset.at) === faceAt(target)));
  return changed;
}

// ── 돌리기 ──

function go(to) {
  const changed = select(to);
  if (pos !== to || root.classList.contains('turning')) {
    startTurn();
    const from = pos;
    const time = isFlat() ? FADE_MS : TURN_MS;
    let start;
    const step = (now) => {
      start ??= now;
      const t = Math.min(1, (now - start) / time);
      pos = from + (to - from) * (1 - (1 - t) ** 3);
      draw();
      if (t < 1) frame = requestAnimationFrame(step);
      else endTurn();
    };
    frame = requestAnimationFrame(step);
  }
  if (!changed) return;
  const { node, at } = faces.find((f) => f.at === faceAt(to));
  node.style.visibility = 'visible'; // 숨은 면에는 초점을 줄 수 없다
  (at ? node : document.querySelector('#search-input')).focus({ preventScroll: true });
  if (root.classList.contains('turning')) draw();
}

// 그 면까지 가까운 쪽으로 돈다.
const goFace = (at) => go(target + distance(at, target));
export const showFace = (at) => goFace(at); // 커맨드 덱 [세션 > 세션 카드로]

// ── 왼쪽 버튼 끌기 ── 빈 배경에서만. 가로면 카드를 넘기고, 세로면 INBOX를 열고 닫는다. 오른쪽 클릭은 크롬 기본 메뉴

// 글자가 실제로 그려진 자리인지
function onText(node, x, y) {
  const range = document.createRange();
  return [...node.childNodes].some((child) => {
    if (child.nodeType !== Node.TEXT_NODE || !child.data.trim()) return false;
    range.selectNodeContents(child);
    return [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  });
}

function isBackground({ target: node, clientX, clientY }) {
  if (!(node instanceof Element) || node.closest(NOT_BACKGROUND)) return false;
  const inside = node === root || node === document.body || stage.contains(node) || inboxFace?.contains(node);
  return inside && !onText(node, clientX, clientY);
}

function onDown(e) {
  if (drag || e.button !== 0 || e.pointerType !== 'mouse' || dialogOpen() || !isBackground(e)) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: 0, mode: null };
}

// 10px를 넘으면 더 많이 움직인 쪽으로 정한다. 할 수 없는 쪽이면 그냥 둔다(보통 마우스 동작 그대로).
function pickMode(dx, dy) {
  if (Math.abs(dx) >= Math.abs(dy)) return inboxOpen() ? 'none' : 'turn';
  return inboxOpen() || (faceAt(target) === 0 && !root.classList.contains('turning')) ? 'page' : 'none';
}

function onMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  if (!(e.buttons & 1)) return drop();
  if (!drag.mode) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) <= DRAG_PX) return;
    drag.mode = pickMode(dx, dy);
    if (drag.mode === 'none') return;
    getSelection()?.removeAllRanges();
    root.classList.add('dragging-cards');
    root.setPointerCapture(e.pointerId); // 창 밖에서 떼도 안다
    if (drag.mode === 'turn') {
      drag.from = pos;
      drag.x = e.clientX; // 여기서부터 넘겨 툭 튀지 않게 한다
      startTurn();
    }
  }
  if (drag.mode !== 'turn') return;
  pos = drag.from - (e.clientX - drag.x) / (stage.clientWidth * DRAG_WIDTH);
  draw();
}

function drop(e) {
  if (!drag) return;
  const { mode, y } = drag;
  drag = null;
  if (!mode || mode === 'none') return;
  root.classList.remove('dragging-cards');
  blockClick = true; // 끌고 뗀 뒤에 오는 click은 버린다
  setTimeout(() => (blockClick = false));
  if (mode === 'turn') return go(Math.round(pos));
  const dy = Number.isFinite(e?.clientY) ? e.clientY - y : 0;
  if (!inboxOpen() && dy <= -PAGE_PX) openInbox();
  else if (inboxOpen() && dy >= PAGE_PX) closeInbox();
}

function onClick(e) {
  if (!blockClick) return;
  e.preventDefault();
  e.stopPropagation();
  blockClick = false;
}

// ── 가로 스와이프 ──
let swiped = 0;
let swipeDone = false;
let swipeTimer;

// 가로로 스크롤할 것이 있는 자리면 그쪽에 맡긴다.
function scrollsSideways(node) {
  for (let n = node; n instanceof Element && n !== stage; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth && (n.matches('input, textarea') || /auto|scroll/.test(getComputedStyle(n).overflowX))) return true;
  }
  return false;
}

function onWheel(e) {
  if (e.ctrlKey || e.shiftKey || drag?.mode === 'turn' || hasDialog()) return;
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5 || scrollsSideways(e.target)) return;
  e.preventDefault(); // 크롬의 뒤로 가기 스와이프
  clearTimeout(swipeTimer);
  swipeTimer = setTimeout(() => {
    swiped = 0;
    swipeDone = false;
  }, SWIPE_REST_MS);
  if (swipeDone) return;
  swiped += e.deltaX * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
  if (Math.abs(swiped) < SWIPE_PX) return;
  swipeDone = true;
  go(target + Math.sign(swiped));
}

// ── 키보드 ──

const onlyAlt = (e) => e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;

function onKey(e) {
  if (e.isComposing || hasDialog()) return;
  if (onlyAlt(e) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault(); // 크롬의 뒤로·앞으로 가기
    if (!e.repeat) go(target + (e.key === 'ArrowLeft' ? -1 : 1));
  } else if (e.key === 'Escape' && faceAt(target) && !e.defaultPrevented) goFace(0);
}

// 커맨드 덱 단축키(js/deck.js)의 결과는 앞면에 나오므로 먼저 돌아온다.
function onDeckKey(e) {
  if (faceAt(target) && onlyAlt(e) && /^Digit[1-9]$/.test(e.code) && !hasDialog()) goFace(0);
}

// 처음 돌릴 때 한 번만 읽는다.
function sessionFace() {
  const face = document.querySelector('#session-face');
  const note = face.querySelector('.session-note');
  const say = (message, error = false) => {
    note.textContent = message;
    note.className = `session-note ${error ? 'error-text' : 'hint'}`;
    note.hidden = !message;
  };
  const init = () => {
    initGroupSave(face.querySelector('.group-save'), face.querySelector('.group-pick'), say);
    initRecentClosed(face.querySelector('.recent-closed ul')).catch(console.error);
    return initSessionCards(face.querySelector('.session-cards'), face.querySelector('h2 small'));
  };
  let ready = null;
  return () => (ready ??= init());
}

export function initCardFlip() {
  const prepare = [null, initWordFace(), sessionFace(), initMemoFace()];
  for (const face of faces) face.prepare = prepare[face.at];
  select(0);
  endTurn();

  addEventListener('pointerdown', onDown);
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', (e) => e.pointerId === drag?.id && drop(e));
  addEventListener('pointercancel', () => drop());
  addEventListener('blur', () => drop());
  addEventListener('click', onClick, true);
  addEventListener('wheel', onWheel, { passive: false });
  addEventListener('keydown', onKey);
  addEventListener('keydown', onDeckKey, true);
  addEventListener('resize', () => root.classList.contains('turning') && draw());

  for (const [step, handle] of Object.entries(handles)) handle.addEventListener('click', () => go(target + Number(step)));
  for (const dot of dots) dot.addEventListener('click', () => goFace(Number(dot.dataset.at)));
}
