// Vault 삭제: 확인 창, 지우기, 10초 동안 되돌리기. 문서와 단어장이 함께 쓴다.
import { deleteDocs, restoreDocs } from './vault.js';
import { deleteWords, restoreWords } from './words.js';
import { saveDocs, saveWords } from './export.js';
import { el } from './utils.js';

const UNDO_MS = 10000;
const DONE_MS = 2000;

const KINDS = {
  docs: { label: '문서', name: (doc) => doc.title, remove: deleteDocs, restore: restoreDocs, save: saveDocs },
  words: { label: '단어', name: (w) => w.word, remove: deleteWords, restore: restoreWords, save: saveWords },
};

// ── 되돌리기 안내 ── 새로 지우면 앞의 안내는 사라진다.
let bar = null;
let timer;

function closeBar() {
  clearInterval(timer);
  bar?.remove();
  bar = null;
}

function showUndo(message, restore) {
  closeBar();
  const until = Date.now() + UNDO_MS;
  const text = el('span', { textContent: message });
  const left = el('span', { className: 'hint', 'aria-hidden': 'true' });
  const button = el('button', {
    type: 'button',
    textContent: '되돌리기',
    onclick: async () => {
      clearInterval(timer);
      button.disabled = true;
      try {
        await restore();
      } catch (e) {
        console.error(e);
        text.textContent = '되돌리지 못했어요.';
        button.textContent = '다시 시도';
        button.disabled = false;
        return;
      }
      if (bar !== mine) return; // 그사이 다른 것을 지웠다
      mine.replaceChildren('되돌렸어요.');
      timer = setTimeout(closeBar, DONE_MS);
    },
  });
  const mine = el('div', { id: 'undo' }, text, left, button);
  mine.setAttribute('role', 'status');
  bar = mine;
  const tick = () => {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    if (seconds <= 0) return closeBar();
    left.textContent = `${seconds}초`;
  };
  document.body.append(mine);
  tick();
  timer = setInterval(tick, 250);
}

// 지우고 되돌리기를 띄운다. kind: 'docs' | 'words'
export async function removeItems(kind, items) {
  const { label, name, remove, restore } = KINDS[kind];
  const removed = await remove(items);
  if (!removed.length) return;
  const what = removed.length === 1 ? `'${name(removed[0].item)}' ${label}` : `${label} ${removed.length}개`;
  showUndo(`${what}를 지웠어요.`, () => restore(removed));
}

// 줄마다 있는 [삭제]. 지운 뒤에는 저장소의 변화를 보고 목록이 다시 그려진다.
export function trashButton(kind, item) {
  const button = el('button', {
    type: 'button',
    className: 'trash',
    textContent: '삭제',
    title: '삭제',
    'aria-label': `${KINDS[kind].name(item)} 삭제`,
    onclick: async () => {
      button.disabled = true;
      try {
        await removeItems(kind, [item]);
      } catch (e) {
        console.error(e);
        button.disabled = false;
        button.textContent = '다시 시도';
      }
    },
  });
  return button;
}

// [전체 삭제] 확인 창. 창을 연 때의 목록만 지우므로, 그 뒤에 저장한 것은 남는다.
function confirmAll(kind, items) {
  const { label, save } = KINDS[kind];
  const status = el('p', { className: 'hint', hidden: true });
  status.setAttribute('role', 'status');
  const say = (message, className) => Object.assign(status, { textContent: message, className, hidden: false });

  const run = async (download) => {
    for (const b of [both, only]) b.disabled = true;
    try {
      if (download) {
        say('내려받는 중… 파일이 저장되면 지워요.', 'hint');
        await save(items);
        if (!dialog.open) return; // 기다리는 동안 취소했다
      }
    } catch (e) {
      console.error(e);
      say('내려받지 못해서 지우지 않았어요.', 'error-text');
      for (const b of [both, only]) b.disabled = false;
      return;
    }
    try {
      await removeItems(kind, items);
      dialog.close();
    } catch (e) {
      console.error(e);
      say('지우지 못했어요. 다시 시도하세요.', 'error-text');
      for (const b of [both, only]) b.disabled = false;
    }
  };

  const both = el('button', { type: 'button', className: 'danger', textContent: '.md로 내려받고 삭제', onclick: () => run(true) });
  const only = el('button', { type: 'button', className: 'danger', textContent: '그냥 삭제', onclick: () => run(false) });
  const cancel = el('button', { type: 'button', textContent: '취소', autofocus: true, onclick: () => dialog.close() });
  const title = el('h2', { id: 'delete-title', textContent: 'DELETE ALL' });
  const dialog = el(
    'dialog',
    { className: 'confirm-delete', 'aria-labelledby': 'delete-title' },
    title,
    el('p', { textContent: `저장한 ${label} ${items.length}개를 모두 지울까요?` }),
    el('p', { className: 'hint', textContent: '지운 뒤 10초 동안 되돌릴 수 있어요.' }),
    status,
    el('div', { className: 'doc-actions' }, both, only, cancel),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

export const deleteAllButton = (kind, items) =>
  el('button', { type: 'button', className: 'danger', textContent: '전체 삭제', onclick: () => confirmAll(kind, items) });
