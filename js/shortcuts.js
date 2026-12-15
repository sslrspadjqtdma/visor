// F12 즐겨찾기: 추가·수정·삭제, 드래그 정렬, 파비콘. 최대 12개.
import { get, update, onChange } from './storage.js';
import { sendPageLink } from './send-phone.js';
import { showCardHere } from './mail-view.js';
import { el, faviconUrl, normalizeUrl } from './utils.js';

export const MAX = 12;

// fromId 항목을 toId 항목이 있던 자리로 옮긴다.
function moveItem(list, fromId, toId) {
  const from = list.findIndex((s) => s.id === fromId);
  const to = list.findIndex((s) => s.id === toId);
  if (from < 0 || to < 0) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

const sorted = (list) => [...list].sort((a, b) => a.order - b.order);

// 순서대로 정렬한 목록을 고친 뒤 order를 다시 매겨 저장한다.
const save = (change) =>
  update('shortcuts', (list) => change(sorted(list)).map((s, order) => ({ ...s, order })));

const grid = document.querySelector('#shortcuts');
const dialog = document.querySelector('#shortcut-dialog');
const form = document.querySelector('#shortcut-form');
const error = document.querySelector('#shortcut-error');

let items = [];
let openIn = 'current';
let editingId = null; // null이면 새로 추가
let dragId = null;

function tile(item) {
  const link = el(
    'a',
    {
      href: item.url,
      title: `${item.name}\n${item.url}`,
      draggable: false,
      target: openIn === 'new' ? '_blank' : '_self',
      rel: 'noopener',
    },
    el('img', { src: faviconUrl(item.url), alt: '', width: 28, height: 28, draggable: false }),
    el('span', { textContent: item.name }),
  );
  const edit = el('button', {
    type: 'button',
    className: 'icon-button edit',
    textContent: '✎',
    'aria-label': `${item.name} 수정`,
    onclick: () => openDialog(item),
  });
  const node = el('div', { className: 'shortcut', draggable: true }, link, edit);

  node.addEventListener('dragstart', (e) => {
    dragId = item.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-visor-shortcut', item.id);
    node.classList.add('dragging');
  });
  node.addEventListener('dragend', () => {
    dragId = null;
    node.classList.remove('dragging');
  });
  node.addEventListener('dragover', (e) => {
    if (!dragId || dragId === item.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    node.classList.add('drop-target');
  });
  node.addEventListener('dragleave', (e) => {
    if (!node.contains(e.relatedTarget)) node.classList.remove('drop-target');
  });
  node.addEventListener('drop', (e) => {
    if (!dragId) return;
    e.preventDefault();
    node.classList.remove('drop-target');
    const fromId = dragId;
    save((list) => moveItem(list, fromId, item.id));
  });
  return node;
}

function render() {
  const nodes = items.map(tile);
  if (items.length < MAX) {
    nodes.push(
      el('button', {
        type: 'button',
        className: 'shortcut add',
        textContent: '+',
        'aria-label': '즐겨찾기 추가',
        onclick: () => openDialog(null),
      }),
    );
  }
  if (!items.length) nodes.push(el('p', { className: 'shortcut-empty hint', textContent: '+를 눌러 자주 가는 사이트를 추가하세요.' }));
  grid.replaceChildren(...nodes);
  document.querySelector('#shortcut-count').textContent = `${items.length}/${MAX}`;
}

function showError(message) {
  error.textContent = message;
  error.hidden = !message;
}

function openDialog(item) {
  editingId = item?.id ?? null;
  document.querySelector('#shortcut-dialog-title').textContent = item ? '즐겨찾기 수정' : '즐겨찾기 추가';
  document.querySelector('#shortcut-delete').hidden = !item;
  document.querySelector('#shortcut-phone').hidden = !item; // 저장한 즐겨찾기만 보낸다
  form.elements.siteName.value = item?.name ?? '';
  form.elements.siteUrl.value = item?.url ?? '';
  showError('');
  dialog.showModal();
  form.elements.siteName.focus();
}

async function submit(e) {
  e.preventDefault();
  const name = form.elements.siteName.value.trim();
  const url = normalizeUrl(form.elements.siteUrl.value);
  if (!name) return showError('이름을 입력하세요.');
  if (!url) return showError('http 또는 https 주소를 입력하세요. 예: youtube.com');

  dialog.close();
  const id = editingId;
  await save((list) => {
    if (id) return list.map((s) => (s.id === id ? { ...s, name, url } : s));
    // 다른 탭에서 먼저 12개를 채웠으면 더 넣지 않는다.
    return list.length >= MAX ? list : [...list, { id: crypto.randomUUID(), name, url }];
  });
}

export async function initShortcuts() {
  form.addEventListener('submit', submit);
  document.querySelector('#shortcut-cancel').addEventListener('click', () => dialog.close());
  // 즐겨찾기 링크를 폰으로(이름과 주소 두 줄)
  document.querySelector('#shortcut-phone').addEventListener('click', async () => {
    const item = items.find((s) => s.id === editingId);
    if (!item) return;
    dialog.close();
    await sendPageLink({ title: item.name, url: item.url }, showCardHere);
  });
  document.querySelector('#shortcut-delete').addEventListener('click', () => {
    const id = editingId;
    dialog.close();
    save((list) => list.filter((s) => s.id !== id));
  });
  onChange('shortcuts', (list) => {
    items = sorted(list);
    render();
  });
  onChange('settings', (s) => {
    if (s.openIn === openIn) return;
    openIn = s.openIn;
    render();
  });
  const [list, settings] = await Promise.all([get('shortcuts'), get('settings')]);
  items = sorted(list);
  openIn = settings.openIn;
  render();
}
