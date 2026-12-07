// F21 AI 응답 영역: 검색 바 위 카드에 답변·안내·오류를 보여 준다.

const card = document.querySelector('#response');
const text = document.querySelector('#response-text');
const action = document.querySelector('#response-action');
let onAction = null;
let onClosed = null;

// message는 글자나 DOM 요소. doneLabel이 있으면 버튼은 한 번만 눌리고, 끝나면 그 글자로 바뀐다.
export function showResponse(
  message,
  { error = false, loading = false, actionLabel = '', doneLabel = '', onClick = null, onClose = null } = {},
) {
  text.replaceChildren(message);
  text.scrollTop = 0;
  card.classList.toggle('loading', loading);
  card.classList.toggle('error', error);
  action.textContent = actionLabel;
  action.hidden = !actionLabel;
  action.disabled = false;
  action.dataset.done = doneLabel;
  onAction = onClick;
  onClosed = onClose;
  card.hidden = false;
}

export function hideResponse() {
  card.hidden = true;
  onClosed?.();
  onClosed = null;
}

async function clickAction() {
  const run = onAction;
  const done = action.dataset.done;
  if (!done) return run?.();
  action.disabled = true;
  let label = done;
  try {
    await run();
  } catch (e) {
    console.error(e);
    label = '실패 · 다시 시도';
  }
  if (onAction !== run) return; // 그사이 다른 내용으로 바뀌었다
  action.textContent = label;
  action.disabled = label === done;
}

export function initResponse() {
  action.addEventListener('click', clickAction);
  document.querySelector('#response-close').addEventListener('click', hideResponse);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) hideResponse();
  });
}
