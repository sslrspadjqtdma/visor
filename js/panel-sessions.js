// F25 떠 있는 창·사이드 패널의 세션: 작은 목록과 [+ 세션에 추가].
import { initSessionCards } from './session-cards.js';
import { save } from './session-view.js';
import { currentTab, listSessions } from './sessions.js';
import { el } from './utils.js';

const add = document.querySelector('#session-add');
const form = document.querySelector('#session-form');
const status = document.querySelector('#session-status');

function say(message, error = false) {
  status.textContent = message;
  status.className = error ? 'error-text' : 'hint';
  status.hidden = !message;
}

async function toggle(open) {
  form.hidden = !open;
  add.setAttribute('aria-expanded', String(open));
  if (!open) return;
  say('');
  form.elements.session.focus();
  const options = (await listSessions()).map(({ name }) => el('option', { value: name }));
  document.querySelector('#session-names').replaceChildren(...options);
}

async function submit(e) {
  e.preventDefault();
  const button = form.querySelector('[type=submit]');
  if (button.disabled) return;
  button.disabled = true; // 두 번 눌리지 않게
  try {
    const name = form.elements.session.value.replace(/\s+/g, ' ').trim();
    const { message, error = false } = await save(name, await currentTab());
    say(message, error);
    if (!error) {
      form.reset();
      toggle(false);
    }
  } catch (err) {
    console.error(err);
    say('세션에 담지 못했어요. 다시 시도하세요.', true);
  }
  button.disabled = false;
}

export function initPanelSessions() {
  const box = document.querySelector('#sessions');
  add.addEventListener('click', () => toggle(form.hidden));
  form.addEventListener('submit', submit);
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    toggle(false);
    add.focus();
  });
  return initSessionCards(box.querySelector('.session-cards'), box.querySelector('h2 small'));
}
