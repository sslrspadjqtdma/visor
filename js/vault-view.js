// F3 Vault 보기: 응답 영역에 제목 목록 → 클릭하면 전문.
import { listDocs } from './vault.js';
import { showResponse, hideResponse } from './response.js';
import { el } from './utils.js';

function showDoc(doc) {
  const day = doc.created.slice(0, 16).replace('T', ' ');
  const node = el(
    'article',
    {},
    el('strong', { textContent: doc.title }),
    el('div', { className: 'hint', textContent: `${day} · ${doc.file}` }),
    // 글자 그대로 보여 주므로 제목 기호(##)만 뺀다.
    el('div', { className: 'doc-body', textContent: doc.body.replace(/^#{1,6} /gm, '') }),
  );
  showResponse(node, { actionLabel: '목록', onClick: showVault });
}

async function showVault() {
  hideResponse(); // 실행 중인 AI 요청이 있으면 취소한다
  const docs = await listDocs();
  if (!docs.length) return showResponse('저장한 문서가 없어요. AI 답변의 [Vault에 저장]을 누르면 여기에 모여요.');
  const rows = docs.map((doc) =>
    el(
      'li',
      {},
      el(
        'button',
        { type: 'button', onclick: () => showDoc(doc) },
        el('span', { className: 'hint', textContent: doc.created.slice(0, 10) }),
        el('span', { className: 'title', textContent: doc.title }),
      ),
    ),
  );
  showResponse(el('ul', { className: 'doc-list' }, ...rows));
}

export function initVault() {
  document.querySelector('#vault-button').addEventListener('click', showVault);
}
