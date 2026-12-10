// F3 Vault 보기: 응답 영역에 제목 목록 → 클릭하면 전문.
import { listDocs } from './vault.js';
import { showResponse, hideResponse } from './response.js';
import { exportButton, toMarkdown } from './export.js';
import { sendPhoneButton } from './send-phone-ui.js';
import { findWords } from './words.js';
import { deleteAllButton, removeItems, trashButton } from './vault-delete.js';
import { onChange } from './storage.js';
import { el } from './utils.js';

// 문서 전문의 [삭제] 버튼
function deleteButton(doc, onDeleted) {
  const button = el('button', {
    type: 'button',
    className: 'delete',
    textContent: '삭제',
    'aria-label': `${doc.title} 삭제`,
    onclick: async () => {
      button.disabled = true;
      try {
        await removeItems('docs', [doc]);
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

// 지우거나 되돌리면(다른 화면에서도) 마지막으로 연 목록을 다시 그린다.
let drawDocs = null;
let drawWords = null;
let watching = false;

function watch() {
  if (watching) return;
  watching = true;
  onChange('vault', (list) => drawDocs?.(list.toReversed()));
  onChange('settings', (now, before) => {
    if (JSON.stringify(now.words) !== JSON.stringify(before.words)) drawWords?.(now.words.toReversed());
  });
}

const countUp = (heading, count) => heading.replace(/\d+개$/, `${count}개`);

// 문서를 .md 파일로 폰에 보낸다(sendDocument).
const phoneDoc = (doc) =>
  sendPhoneButton(() => [{ blob: new Blob([toMarkdown(doc)], { type: 'text/markdown' }), name: doc.file }], { className: '' });

// 문서 전문
export function docView(doc) {
  const day = doc.created.slice(0, 16).replace('T', ' ');
  const actions = el('div', { className: 'doc-actions' }, exportButton('.md 내려받기', [doc]), phoneDoc(doc));
  const view = el(
    'article',
    {},
    el('strong', { textContent: doc.title }),
    el('div', { className: 'hint', textContent: `${day} · ${doc.file}` }),
    // 글자 그대로 보여 주므로 제목 기호(##)만 뺀다.
    el('div', { className: 'doc-body', textContent: doc.body.replace(/^#{1,6} /gm, '') }),
    actions,
  );
  actions.append(deleteButton(doc, () => view.replaceChildren('문서를 지웠어요.')));
  return view;
}

// 제목 목록. 문서를 열었다가 [목록]을 누르면 이 목록으로 돌아온다.
// heading이 있으면 찾은 문서만, 없으면 전체 목록이다.
export function listView(docs, heading = '') {
  const view = el('div');
  const back = () => (heading ? showResponse(view) : showVault());
  const row = (doc) =>
    el(
      'li',
      {},
      el(
        'button',
        { type: 'button', className: 'doc-open', onclick: () => showResponse(docView(doc), { actionLabel: '목록', onClick: back }) },
        el('span', { className: 'hint', textContent: doc.created.slice(0, 10) }),
        el('span', { className: 'title', textContent: doc.title }),
      ),
      trashButton('docs', doc),
    );
  function draw(left) {
    if (!left.length && !heading) {
      view.replaceChildren('저장한 문서가 없어요. AI 답변의 [Vault에 저장]을 누르면 여기에 모여요.');
      return;
    }
    const top = countUp(heading, left.length);
    const label = `${heading ? '찾은' : '전체'} 문서 ${left.length}개 .md로 내려받기`;
    const head = el('div', { className: 'doc-actions' });
    if (heading) head.append(el('span', { className: 'hint', textContent: top }));
    if (left.length) head.append(exportButton(label, left));
    if (!heading) head.append(deleteAllButton('docs', left));
    if (heading) view.dataset.summary = top; // Vault 피드에 적을 글
    view.replaceChildren(head, el('ul', { className: 'doc-list' }, ...left.map(row)));
  }
  const found = new Set(docs.map((d) => d.file + d.created));
  drawDocs = (all) => draw(heading ? all.filter((d) => found.has(d.file + d.created)) : all);
  watch();
  draw(docs);
  return view;
}

// F23 단어장: 단어·품사·뜻·저장 날짜·출처·[삭제]
export function wordsView(words, heading = '') {
  const view = el('div');
  const row = (item) => {
    const { word, meaning, pos, source, saved } = item;
    const info = el('div', { className: 'hint', textContent: saved });
    if (/^https?:/.test(source)) {
      info.append(' · ', el('a', { href: source, target: '_blank', rel: 'noopener noreferrer', textContent: new URL(source).hostname }));
    }
    const text = el('div', { className: 'title' }, el('strong', { textContent: word }), ` ${pos ? `(${pos}) ` : ''}${meaning}`, info);
    return el('li', {}, text, trashButton('words', item));
  };
  function draw(left) {
    const empty = el('li', { className: 'hint', textContent: '저장한 단어가 없어요. 번역 결과의 [☆ 저장]을 누르면 여기에 모여요.' });
    const nodes = [];
    if (heading) nodes.push(el('div', { className: 'hint', textContent: countUp(heading, left.length) }));
    else if (left.length) nodes.push(el('div', { className: 'doc-actions' }, deleteAllButton('words', left)));
    view.replaceChildren(...nodes, el('ul', { className: 'word-list' }, ...(left.length ? left.map(row) : [empty])));
  }
  const found = new Set(words.map((w) => w.word));
  drawWords = (all) => draw(heading ? all.filter((w) => found.has(w.word)) : all);
  watch();
  draw(words);
  return view;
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
  showResponse(el('div', {}, tabs(now), listView(await listDocs())));
}

export function initVault() {
  document.querySelector('#vault-button').addEventListener('click', showVault);
}
