// F3 Vault 보기: 응답 영역에 제목 목록 → 클릭하면 전문.
import { deleteDoc, listDocs } from './vault.js';
import { showResponse, hideResponse } from './response.js';
import { docText } from './telegram.js';
import { exportButton } from './export.js';
import { phoneButton } from './phone-button.js';
import { deleteWord, findWords } from './words.js';
import { el } from './utils.js';

// F29 메모의 [삭제] 버튼
function deleteButton(doc, onDeleted) {
  const button = el('button', {
    type: 'button',
    className: 'delete',
    textContent: '삭제',
    'aria-label': `${doc.title} 메모 삭제`,
    onclick: async () => {
      button.disabled = true;
      try {
        await deleteDoc(doc);
        onDeleted();
      } catch (e) {
        console.error(e);
        button.disabled = false;
        button.textContent = '다시 시도';
      }
    },
  });
  return button;
}

// 문서 전문. 메모를 지우면 onDeleted를 부른다.
export function docView(doc, onDeleted = () => {}) {
  const day = doc.created.slice(0, 16).replace('T', ' ');
  const actions = el('div', { className: 'doc-actions' }, exportButton('.md 내려받기', [doc]), phoneButton(docText(doc)));
  const view = el(
    'article',
    {},
    el('strong', { textContent: doc.title }),
    el('div', { className: 'hint', textContent: `${day} · ${doc.file}` }),
    // 글자 그대로 보여 주므로 제목 기호(##)만 뺀다.
    el('div', { className: 'doc-body', textContent: doc.body.replace(/^#{1,6} /gm, '') }),
    actions,
  );
  const deleted = () => {
    onDeleted();
    view.replaceChildren('메모를 지웠어요.');
  };
  if (doc.type === 'memo') actions.append(deleteButton(doc, deleted));
  return view;
}

// 제목 목록. 문서를 열었다가 [목록]을 누르면 이 목록으로 돌아온다.
export function listView(docs, heading = '') {
  let left = docs; // 지우지 않은 문서
  const view = el('div');
  const drop = (doc) => {
    left = left.filter((d) => d !== doc);
    draw();
  };
  const back = () => (heading ? showResponse(view) : showVault());
  const row = (doc) =>
    el(
      'li',
      {},
      el(
        'button',
        { type: 'button', className: 'doc-open', onclick: () => showResponse(docView(doc, () => drop(doc)), { actionLabel: '목록', onClick: back }) },
        el('span', { className: 'hint', textContent: doc.created.slice(0, 10) }),
        el('span', { className: 'title', textContent: doc.title }),
      ),
      ...(doc.type === 'memo' ? [deleteButton(doc, () => drop(doc))] : []),
    );
  // heading이 있으면 찾은 문서만, 없으면 전체 목록이다.
  function draw() {
    const top = heading && heading.replace(/\d+개$/, `${left.length}개`);
    const label = `${heading ? '찾은' : '전체'} 문서 ${left.length}개 .md로 내려받기`;
    const head = el('div', { className: 'doc-actions' });
    if (heading) head.append(el('span', { className: 'hint', textContent: top }));
    if (left.length) head.append(exportButton(label, left));
    if (heading) view.dataset.summary = top; // Vault 피드에 적을 글
    view.replaceChildren(head, el('ul', { className: 'doc-list' }, ...left.map(row)));
  }
  draw();
  return view;
}

// F23 단어장: 단어·품사·뜻·저장 날짜·출처·[삭제]
export function wordsView(words, heading = '') {
  const list = el('ul', { className: 'word-list' });
  const showEmpty = () => !list.children.length && list.append(el('li', { className: 'hint', textContent: '저장한 단어가 없어요. 번역 결과의 [☆ 저장]을 누르면 여기에 모여요.' }));
  const rows = words.map(({ word, meaning, pos, source, saved }) => {
    const remove = el('button', {
      type: 'button',
      textContent: '삭제',
      'aria-label': `${word} 삭제`,
      onclick: async () => {
        remove.disabled = true;
        try {
          await deleteWord(word);
          row.remove();
          showEmpty();
        } catch (e) {
          console.error(e);
          remove.disabled = false;
          remove.textContent = '다시 시도';
        }
      },
    });
    const info = el('div', { className: 'hint', textContent: saved });
    if (/^https?:/.test(source)) {
      info.append(' · ', el('a', { href: source, target: '_blank', rel: 'noopener noreferrer', textContent: new URL(source).hostname }));
    }
    const text = el('div', { className: 'title' }, el('strong', { textContent: word }), ` ${pos ? `(${pos}) ` : ''}${meaning}`, info);
    const row = el('li', {}, text, remove);
    return row;
  });
  list.append(...rows);
  showEmpty();
  return el('div', {}, ...(heading ? [el('div', { className: 'hint', textContent: heading })] : []), list);
}

// 전체 보기의 [문서] [단어장] 탭
function tabs(now) {
  const tab = (name, textContent) =>
    el('button', { type: 'button', textContent, 'aria-pressed': String(name === now), onclick: () => showVault(name) });
  return el('div', { className: 'vault-tabs' }, tab('docs', '문서'), tab('words', '단어장'));
}

export async function showVault(name) {
  const now = name === 'words' ? 'words' : 'docs';
  hideResponse(); // 실행 중인 AI 요청이 있으면 취소한다
  if (now === 'words') return showResponse(el('div', {}, tabs(now), wordsView(await findWords())));
  const docs = await listDocs();
  const empty = '저장한 문서가 없어요. AI 답변의 [Vault에 저장]을 누르면 여기에 모여요.';
  showResponse(el('div', {}, tabs(now), docs.length ? listView(docs) : empty));
}

export function initVault() {
  document.querySelector('#vault-button').addEventListener('click', showVault);
}
