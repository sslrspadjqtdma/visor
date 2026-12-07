// F21 AI 응답 영역: 검색 바 위 카드에 답변·안내·오류를 보여 준다.

const card = document.querySelector('#response');
const text = document.querySelector('#response-text');
const action = document.querySelector('#response-action');
let onAction = null;
let onClosed = null;

export function showResponse(message, { error = false, loading = false, actionLabel = '', onClick = null, onClose = null } = {}) {
  text.textContent = message;
  text.scrollTop = 0;
  card.classList.toggle('loading', loading);
  card.classList.toggle('error', error);
  action.textContent = actionLabel;
  action.hidden = !actionLabel;
  onAction = onClick;
  onClosed = onClose;
  card.hidden = false;
}

export function hideResponse() {
  card.hidden = true;
  onClosed?.();
  onClosed = null;
}

export function initResponse() {
  action.addEventListener('click', () => onAction?.());
  document.querySelector('#response-close').addEventListener('click', hideResponse);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) hideResponse();
  });
}
