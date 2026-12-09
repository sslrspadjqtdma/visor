// F25 떠 있는 창·사이드 패널의 세션: 접었다 펴는 작은 목록과 [+ 세션에 추가].
import { initSessionCards } from './session-cards.js';
import { initGroupSave } from './group-save.js';
import { initRecentClosed } from './recent-closed.js';
import { save } from './session-view.js';
import { get, onChange, update } from './storage.js';
import { currentTab, listSessions } from './sessions.js';
import { el } from './utils.js';

const add = document.querySelector('#session-add');
const form = document.querySelector('#session-form');
const picks = document.querySelector('#session-pick');
const fresh = document.querySelector('#session-new');
const status = document.querySelector('#session-status');

function say(message, error = false) {
  status.textContent = message;
  status.className = error ? 'error-text' : 'hint';
  status.hidden = !message;
}

// 고르는 목록: 최근에 쓴 세션부터, 맨 아래에 [새 세션 만들기]
async function toggle(open) {
  form.hidden = !open;
  add.setAttribute('aria-expanded', String(open));
  if (!open) return;
  say('');
  form.reset();
  fresh.hidden = true;
  picks.hidden = false;
  picks.replaceChildren();
  const row = (name, hint, onclick) => el('li', {}, el('button', { type: 'button', onclick }, el('span', { textContent: name }), el('small', { className: 'hint', textContent: hint })));
  const rows = (await listSessions()).map(({ id, name, tabs }) => row(name, `${tabs.length}개`, () => put(name, id)));
  picks.replaceChildren(...rows, row('+ 새 세션 만들기', '', nameNew));
  picks.querySelector('button').focus();
}

function nameNew() {
  picks.hidden = true;
  fresh.hidden = false;
  form.elements.session.focus();
}

let putting = false; // 두 번 눌리지 않게

async function put(name, id) {
  if (putting) return;
  putting = true;
  try {
    const { message, error = false } = await save(name, await currentTab(), id);
    if (!error) toggle(false);
    say(message, error);
    if (!error) add.focus();
  } catch (err) {
    console.error(err);
    say('세션에 담지 못했어요. 다시 시도하세요.', true);
  }
  putting = false;
}

function submit(e) {
  e.preventDefault();
  if (!fresh.hidden) put(form.elements.session.value.replace(/\s+/g, ' ').trim());
}

// 접은 상태를 기억한다. 열려 있는 다른 창도 함께 바뀐다.
async function initFold(box) {
  const button = box.querySelector('#session-toggle');
  const fold = (open) => {
    button.setAttribute('aria-expanded', String(open));
    box.querySelector('.session-cards').hidden = !open;
  };
  button.addEventListener('click', () => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    fold(open);
    update('sessionsOpen', () => open).catch(console.error);
  });
  onChange('sessionsOpen', fold);
  fold(await get('sessionsOpen'));
}

export function initPanelSessions() {
  const box = document.querySelector('#sessions');
  initFold(box).catch(console.error);
  // 고르는 목록은 하나만 열어 둔다.
  const group = box.querySelector('.group-save');
  const closeGroups = initGroupSave(group, box.querySelector('.group-pick'), say);
  group.addEventListener('click', () => toggle(false));
  add.addEventListener('click', () => {
    closeGroups();
    toggle(form.hidden);
  });
  initRecentClosed(document.querySelector('.recent-closed ul')).catch(console.error);
  form.addEventListener('submit', submit);
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    toggle(false);
    add.focus();
  });
  return initSessionCards(box.querySelector('.session-cards'), box.querySelector('h2 small'));
}
