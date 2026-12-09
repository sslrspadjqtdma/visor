// F25 최근 닫은 탭·창: 새 탭의 세션 면과 떠 있는 창·사이드 패널이 함께 쓴다. 저장하거나 Gemini로 보내지 않는다.
import { timeLabel } from './sessions.js';
import { el, faviconUrl } from './utils.js';

const MAX_ROWS = 10;

const isWeb = (url) => /^https?:\/\//i.test(url ?? '');

// 닫은 새 탭이나 chrome:// 페이지는 뺀다. 빼고도 10개가 남도록 크롬이 주는 만큼(25개) 받는다.
async function listClosed() {
  const list = await chrome.sessions.getRecentlyClosed();
  return list
    .map(({ tab, window, lastModified }) => {
      const tabs = (tab ? [tab] : (window?.tabs ?? [])).filter((t) => isWeb(t.url));
      const at = lastModified < 1e12 ? lastModified * 1000 : lastModified; // 크롬은 초 단위로 준다
      return { id: (tab ?? window)?.sessionId, isWindow: !tab, tabs, at };
    })
    .filter(({ id, tabs }) => id && tabs.length)
    .slice(0, MAX_ROWS);
}

function row({ id, isWindow, tabs, at }, reload) {
  const [first] = tabs;
  const title = first.title || first.url;
  const name = !isWindow ? title : tabs.length > 1 ? `창 · ${title} 외 ${tabs.length - 1}개` : `창 · ${title}`;
  const button = el(
    'button',
    {
      type: 'button',
      title: tabs.map((t) => t.url).join('\n'),
      'aria-label': `${name} 다시 열기`,
      onclick: async () => {
        button.disabled = true;
        try {
          await chrome.sessions.restore(id);
        } catch (e) {
          console.warn('최근 닫은 탭:', e.message); // 그사이 다른 곳에서 이미 다시 열었다
          reload();
        }
      },
    },
    el('img', { src: faviconUrl(first.url), alt: '', width: 16, height: 16 }),
    el('span', { textContent: name }),
    el('small', { className: 'hint', textContent: timeLabel(at) }),
  );
  return el('li', {}, button);
}

// box: 목록을 넣을 <ul>
export async function initRecentClosed(box) {
  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    const list = await listClosed();
    if (mine !== turn) return; // 더 늦게 부른 것이 있다
    const empty = el('li', { className: 'hint', textContent: '최근에 닫은 탭이 없어요.' });
    box.replaceChildren(...(list.length ? list.map((item) => row(item, reload)) : [empty]));
  };
  const reload = () => load().catch(console.error);
  chrome.sessions.onChanged.addListener(reload);
  await load();
}
