// F32 왼쪽 면 메모장: F29 메모를 적고, 찾고, 고정·수정·삭제한다. Vault의 memo 문서를 그대로 쓴다.
import { onChange } from './storage.js';
import { listDocs } from './vault.js';
import { editMemo, memoText, pinMemo, saveMemo } from './memo.js';
import { trashButton } from './vault-delete.js';
import { el } from './utils.js';

const face = document.querySelector('#memo-face');
const form = face.querySelector('form');
const input = form.elements.text;
const search = face.querySelector('[type=search]');
const list = face.querySelector('ul');
const count = face.querySelector('h2 small');
const status = face.querySelector('[role=status]');

let memos = []; // 최신순
let editing = null; // 고치는 중인 메모 { key, node }. 목록을 다시 그려도 쓰던 글을 남긴다

const keyOf = (doc) => doc.file + doc.created;

function say(message) {
  status.textContent = message;
  status.hidden = !message;
}

// 저장에 성공하면 true
async function attempt(job, message) {
  say('');
  try {
    if ((await job()) !== false) return true;
  } catch (e) {
    console.error(e);
  }
  say(message);
  return false;
}

const isSaveKey = (e) => e.key === 'Enter' && e.ctrlKey && !e.isComposing;

function startEdit(doc) {
  const text = el('textarea', { value: memoText(doc), rows: 5, maxLength: 15000, 'aria-label': '메모 수정' });
  const stop = () => {
    editing = null;
    draw();
  };
  const save = async () => {
    if (!text.value.trim()) return text.focus();
    ok.disabled = true;
    const done = await attempt(() => editMemo(doc, text.value), '메모를 고치지 못했어요. 다시 시도하세요.');
    ok.disabled = false;
    if (done && editing?.node === node) stop();
  };
  const ok = el('button', { type: 'button', className: 'primary', textContent: '저장', title: 'Ctrl+Enter', onclick: save });
  const cancel = el('button', { type: 'button', textContent: '취소', onclick: stop });
  const node = el('li', { className: 'memo' }, text, el('div', { className: 'form-row' }, ok, cancel));
  text.addEventListener('keydown', (e) => {
    if (isSaveKey(e)) save();
    if (e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault(); // 앞면으로 돌아가지 않고 수정만 그만둔다
    stop();
    face.focus({ preventScroll: true });
  });
  editing = { key: keyOf(doc), node };
  draw();
  text.focus();
}

function row(doc) {
  if (editing?.key === keyOf(doc)) return editing.node;
  const pinned = Boolean(doc.pinned);
  const info = el('span', { className: 'hint', textContent: doc.created.slice(0, 16).replace('T', ' ') });
  if (/^https?:/.test(doc.source ?? '')) {
    info.append(' · ', el('a', { href: doc.source, target: '_blank', rel: 'noopener noreferrer', textContent: new URL(doc.source).hostname }));
  }
  const pin = el('button', {
    type: 'button',
    className: 'icon-button pin',
    textContent: '고정',
    title: pinned ? '고정 풀기' : '맨 위에 고정',
    'aria-label': '고정',
    'aria-pressed': String(pinned),
    onclick: () => attempt(() => pinMemo(doc, !pinned), '고정하지 못했어요. 다시 시도하세요.'),
  });
  const edit = el('button', { type: 'button', className: 'icon-button', textContent: '✎', title: '수정', 'aria-label': '수정', onclick: () => startEdit(doc) });
  return el(
    'li',
    { className: pinned ? 'memo pinned' : 'memo' },
    el('div', { className: 'memo-head' }, info, el('span', { className: 'spacer' }), pin, edit, trashButton('docs', doc)),
    el('div', { className: 'memo-text', textContent: memoText(doc) }),
  );
}

function draw() {
  if (editing && !memos.some((doc) => keyOf(doc) === editing.key)) editing = null; // 다른 화면에서 지웠다
  const word = search.value.trim().toLowerCase();
  const has = (doc) => `${memoText(doc)} ${doc.source ?? ''}`.toLowerCase().includes(word);
  const found = memos.filter((doc) => has(doc) || keyOf(doc) === editing?.key);
  const sorted = [...found.filter((doc) => doc.pinned), ...found.filter((doc) => !doc.pinned)];
  const focused = editing?.node.contains(document.activeElement) ? document.activeElement : null;
  count.textContent = String(memos.length);
  const empty = memos.length ? '찾는 메모가 없어요.' : '아직 메모가 없어요. 위에 적어 보세요.';
  list.replaceChildren(...(sorted.length ? sorted.map(row) : [el('li', { className: 'hint', textContent: empty })]));
  focused?.focus({ preventScroll: true });
}

function show(docs) {
  memos = docs.filter((doc) => doc.type === 'memo');
  draw();
}

async function add(e) {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return input.focus();
  input.value = ''; // 저장을 기다리는 동안 또 눌러도 두 번 들어가지 않는다
  input.focus();
  if (await attempt(() => saveMemo({ text }), '메모를 저장하지 못했어요. 다시 시도하세요.')) list.scrollTop = 0;
  else input.value ||= text;
}

// 처음 돌릴 때 목록을 읽는 함수를 돌려준다.
export function initMemoFace() {
  let ready = false;
  return async () => {
    if (ready) return;
    ready = true;
    form.addEventListener('submit', add);
    input.addEventListener('keydown', (e) => isSaveKey(e) && add(e));
    search.addEventListener('input', draw);
    onChange('vault', (docs) => show(docs.toReversed()));
    show(await listDocs());
  };
}
