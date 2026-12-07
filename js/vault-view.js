// F3 Vault 보기: 응답 영역에 제목 목록 → 클릭하면 전문.
import { listDocs } from './vault.js';
import { showResponse, hideResponse } from './response.js';
import { docText } from './telegram.js';
import { phoneButton } from './phone-button.js';
import { el } from './utils.js';

// 문서 전문
export function docView(doc) {
  const day = doc.created.slice(0, 16).replace('T', ' ');
  return el(
    'article',
    {},
    el('strong', { textContent: doc.title }),
    el('div', { className: 'hint', textContent: `${day} · ${doc.file}` }),
    // 글자 그대로 보여 주므로 제목 기호(##)만 뺀다.
    el('div', { className: 'doc-body', textContent: doc.body.replace(/^#{1,6} /gm, '') }),
    phoneButton(docText(doc)),
  );
}

// 제목 목록. 문서를 열었다가 [목록]을 누르면 이 목록으로 돌아온다.
export function listView(docs, heading = '') {
  const back = () => showResponse(listView(docs, heading));
  const rows = docs.map((doc) =>
    el(
      'li',
      {},
      el(
        'button',
        { type: 'button', onclick: () => showResponse(docView(doc), { actionLabel: '목록', onClick: back }) },
        el('span', { className: 'hint', textContent: doc.created.slice(0, 10) }),
        el('span', { className: 'title', textContent: doc.title }),
      ),
    ),
  );
  const list = el('ul', { className: 'doc-list' }, ...rows);
  return heading ? el('div', {}, el('div', { className: 'hint', textContent: heading }), list) : list;
}

export async function showVault() {
  hideResponse(); // 실행 중인 AI 요청이 있으면 취소한다
  const docs = await listDocs();
  if (!docs.length) return showResponse('저장한 문서가 없어요. AI 답변의 [Vault에 저장]을 누르면 여기에 모여요.');
  showResponse(listView(docs));
}

export function initVault() {
  document.querySelector('#vault-button').addEventListener('click', showVault);
}
