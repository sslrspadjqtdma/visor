// 알림함: 알림 카드(메일·다운로드·PHONE SCAN/FILE·SEND TO PHONE·가격·일정 등)를 최근 30개까지 남긴다(chrome.storage.local alertInbox, 백업하지 않음).
// 서비스 워커(js/hud-alert.js)와 새 탭·미니 HUD(js/mail-view.js)가 카드를 띄울 때 logAlert를 부른다. 같은 key는 하나만 두고 맨 위로 올린다.
// 화면: HUD·미니 HUD의 [알림] 버튼(안 읽은 수 배지)과 목록(다시 열기·지우기·모두 지우기).
import { get, onChange, update } from './storage.js';
import { el } from './utils.js';

const MAX_ALERTS = 30;

// 다시 열 때 쓸 모양만 남긴다. 미리보기 그림(data: 주소)과 가격 직접 입력 칸은 남기지 않는다.
function keep({ image, input, ...card }) {
  return { ...card, sticky: true };
}

export async function logAlert(card) {
  if (!card?.title && !card?.heading) return;
  const id = card.key || crypto.randomUUID();
  await update('alertInbox', (list) =>
    [{ id, at: Date.now(), read: false, card: keep(card) }, ...list.filter((a) => a.id !== id)].slice(0, MAX_ALERTS),
  );
}

const clock = (at) => new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

// before(설정·닫기 버튼) 앞에 [알림] 버튼과 목록을 넣는다. reopen(card)는 그 화면에 카드를 다시 띄운다.
// 새 탭은 parts { button, panel }로 이미 있는 버튼(.alert-badge 포함)과 목록 자리를 쓰고, 열고 닫기는 부르는 쪽(js/google-bar.js)이 돌려받은 toggle로 한다.
export function initAlertInbox(before, reopen, parts) {
  const badge = parts?.button.querySelector('.alert-badge') ?? el('span', { className: 'alert-badge', hidden: true });
  const button = parts?.button ?? el('button', { type: 'button', className: 'glow alert-button', 'aria-expanded': 'false', 'aria-haspopup': 'true' }, '알림', badge);
  const panel = parts?.panel ?? el('div', { className: 'alert-inbox', hidden: true, role: 'dialog', 'aria-label': '알림함' });
  const wrap = parts ? null : el('div', { className: 'alert-wrap' }, button, panel);
  if (wrap) before.before(wrap);

  const remove = (id) => update('alertInbox', (list) => list.filter((a) => a.id !== id));
  const clearAll = () => update('alertInbox', () => []);

  function row({ id, at, read, card }) {
    const title = el('div', { className: 'alert-title' }, el('strong', { textContent: card.title ?? '' }), el('span', { className: 'hint', textContent: ` ${clock(at)}` }));
    const text = el('div', { className: 'alert-text', textContent: [card.heading, card.note].filter(Boolean).join(' · ') });
    const open = el('button', { type: 'button', textContent: '다시 열기', onclick: () => reopen(card) });
    const drop = el('button', { type: 'button', textContent: '지우기', onclick: () => remove(id), 'aria-label': `${card.title ?? ''} ${card.heading ?? ''} 알림 지우기` });
    return el('li', { className: read ? '' : 'unread' }, title, text, el('div', { className: 'alert-actions' }, open, drop));
  }

  async function render() {
    const list = await get('alertInbox');
    const unread = list.filter((a) => !a.read).length;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    badge.hidden = !unread;
    button.title = unread ? `알림함 (안 읽은 알림 ${unread}개)` : '알림함';
    button.setAttribute('aria-label', button.title);
    if (panel.hidden) return;
    const head = el('div', { className: 'alert-head' }, el('strong', { textContent: '알림함' }), el('span', { className: 'hint', textContent: ` 최근 ${MAX_ALERTS}개` }));
    const all = el('button', { type: 'button', textContent: '모두 지우기', onclick: clearAll, disabled: !list.length });
    const body = list.length ? el('ul', {}, ...list.map(row)) : el('p', { className: 'hint', textContent: '알림이 없어요.' });
    panel.replaceChildren(el('div', { className: 'alert-top' }, head, all), body);
  }

  // 열면 모두 읽은 것으로 한다.
  async function toggle(open = panel.hidden) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open && (await get('alertInbox')).some((a) => !a.read)) await update('alertInbox', (list) => list.map((a) => ({ ...a, read: true })));
    render();
  }

  onChange('alertInbox', render);
  render();
  if (parts) return { toggle };
  button.addEventListener('click', () => toggle());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !panel.hidden && toggle(false));
  // 바깥을 누르면 닫는다. 누른 줄이 그사이 다시 그려져 문서에서 빠져도 안쪽으로 보게 composedPath로 본다.
  document.addEventListener('click', (e) => !panel.hidden && !e.composedPath().includes(wrap) && toggle(false));
  return { toggle };
}
