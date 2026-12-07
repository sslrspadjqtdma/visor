// 검색 바 위 응답 카드. 안내와 오류를 보여 준다.

const card = document.querySelector('#response');
const text = document.querySelector('#response-text');
const action = document.querySelector('#response-action');
let onAction = null;

export function showResponse(message, { error = false, actionLabel = '', onClick = null } = {}) {
  text.textContent = message;
  card.classList.toggle('error', error);
  action.textContent = actionLabel;
  action.hidden = !actionLabel;
  onAction = onClick;
  card.hidden = false;
}

export function hideResponse() {
  card.hidden = true;
}

export function initResponse() {
  action.addEventListener('click', () => onAction?.());
  document.querySelector('#response-close').addEventListener('click', hideResponse);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) hideResponse();
  });
}
