// F25 세션 카드: 새 탭의 세션 면(F32)과 떠 있는 창·사이드 패널(F19)이 함께 쓴다. 저장은 session-folder.js가 한다.
import { deleteSession, listSessions, onSessionsChange, openSession, removeTab, renameSession } from './sessions.js';
import { openSite } from './sites.js';
import { dateKey, el, faviconUrl } from './utils.js';
import { sendLinkList } from './send-phone.js';
import { showCardHere } from './mail-view.js';

const ICONS = 5;
const CONFIRM_MS = 3000;

const isWeb = (url) => /^https?:\/\//i.test(url);
const icon = (url) => el('img', { src: faviconUrl(url), alt: '', width: 16, height: 16 });

// box: 카드를 넣을 <ul>, count: 세션 수를 적을 요소. 처음 목록을 그리면 끝난다.
export async function initSessionCards(box, count) {
  let sessions = [];
  const opened = new Set(); // 펼친 세션의 ID. 새 탭을 열면 모두 접혀 있다
  let renaming = null; // 이름을 바꾸는 중 { id, node }. 다시 그려도 쓰던 글을 남긴다

  function button(label, name, run, className = '') {
    const node = el('button', {
      type: 'button',
      className,
      textContent: label,
      'aria-label': `${name} ${label}`,
      onclick: async () => {
        node.disabled = true;
        try {
          await run(node);
        } catch (e) {
          console.error(e);
          node.textContent = '실패 · 다시 시도';
        }
        node.disabled = false;
      },
    });
    return node;
  }

  // 되돌릴 수 없으므로 두 번 눌러야 지운다.
  function deleteButton(session) {
    let sure = false;
    return button('삭제', `${session.name} 세션`, (node) => {
      if (sure) return deleteSession(session);
      sure = true;
      node.textContent = '한 번 더 누르면 삭제';
      setTimeout(() => {
        sure = false;
        node.textContent = '삭제';
      }, CONFIRM_MS);
    }, 'danger');
  }

  function startRename(session) {
    const { id, name } = session;
    const input = el('input', { value: name, maxLength: 40, 'aria-label': '새 이름' });
    const error = el('p', { className: 'error-text', hidden: true });
    const stop = () => {
      renaming = null;
      draw();
    };
    const node = el(
      'form',
      { className: 'session-rename' },
      el('div', { className: 'form-row' }, input, el('button', { type: 'submit', textContent: '저장' }), el('button', { type: 'button', textContent: '취소', onclick: stop })),
      error,
    );
    node.addEventListener('submit', async (e) => {
      e.preventDefault();
      const next = input.value.replace(/\s+/g, ' ').trim();
      if (!next || next === name) return next ? stop() : input.focus();
      let problem = '이름을 바꾸지 못했어요. 다시 시도하세요.';
      try {
        const done = await renameSession(session, next);
        if (done && opened.delete(id)) opened.add(done); // 펼쳐 둔 채로 다시 그린다
        problem = done ? '' : '같은 이름의 세션이 있어요.';
      } catch (err) {
        console.error(err);
      }
      if (!problem) return stop();
      error.textContent = problem;
      error.hidden = false;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault(); // 앞면으로 돌아가지 않고 이름 바꾸기만 그만둔다
      stop();
    });
    renaming = { id, node };
    draw();
    input.select();
  }

  function site(session, tab) {
    const { title, url } = tab;
    const link = el('a', { href: url, title: url, target: '_blank', rel: 'noopener noreferrer' }, icon(url), el('span', { textContent: title }));
    // 그냥 누르면 설정(지금 탭·새 탭)대로, Ctrl·가운데 버튼은 크롬이 하던 대로 연다.
    link.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      openSite(title, url);
    });
    return el('li', {}, link, button('빼기', title, () => removeTab(session, tab)));
  }

  function card(session) {
    const { id, name, at } = session;
    const tabs = session.tabs.filter((t) => isWeb(t.url));
    const open = opened.has(id);
    const head = el(
      'button',
      {
        type: 'button',
        className: 'session-open',
        'aria-expanded': String(open),
        onclick: () => {
          if (!opened.delete(id)) opened.add(id);
          draw();
          [...box.querySelectorAll('.session-open')].find((b) => b.dataset.id === id)?.focus({ preventScroll: true });
        },
      },
      el('strong', { textContent: name }),
      el('span', { className: 'session-icons' }, ...tabs.slice(0, ICONS).map((t) => icon(t.url))),
      el('span', { className: 'hint', textContent: `사이트 ${tabs.length}개 · ${dateKey(new Date(at))}` }),
    );
    head.dataset.id = id;
    const node = el('li', { className: open ? 'session-card open' : 'session-card' }, renaming?.id === id ? renaming.node : head);
    if (open) {
      node.append(
        el(
          'div',
          { className: 'session-actions' },
          button('모두 열기', `${name} 세션`, () => openSession(session)),
          button('이름 바꾸기', `${name} 세션`, () => startRename(session)),
          // 세션의 링크 목록을 한 메시지로 폰에 보낸다
          button('📤 폰으로 보내기', `${name} 세션`, () => sendLinkList(`세션: ${name}`, tabs, showCardHere)),
          deleteButton(session),
        ),
        el('ul', {}, ...tabs.map((tab) => site(session, tab))),
      );
    }
    return node;
  }

  function draw() {
    if (renaming && !sessions.some((s) => s.id === renaming.id)) renaming = null;
    const focused = renaming?.node.contains(document.activeElement) ? document.activeElement : null;
    count.textContent = String(sessions.length);
    const empty = el('li', { className: 'hint', textContent: '저장한 세션이 없어요. 떠 있는 VISOR 창(Alt+V)의 [+ 세션에 추가]로 모아 보세요.' });
    box.replaceChildren(...(sessions.length ? sessions.map(card) : [empty]));
    focused?.focus({ preventScroll: true });
  }

  async function load() {
    sessions = await listSessions();
    draw();
  }

  onSessionsChange(load);
  await load();
}
