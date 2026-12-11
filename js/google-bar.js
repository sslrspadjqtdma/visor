// 새 탭 맨 위 얇은 줄 오른쪽의 구글 바(카드 밖, 넘기는 동안 고정): [Gmail][이미지][앱][계정] + [알림][설정]. 미니 HUD에는 넣지 않는다.
// 앱 패널: 위는 '내 즐겨찾기'(설정 googleApps, 백업 포함), 아래는 나머지 구글 앱. 아이콘은 크롬 _favicon(로고 파일을 넣지 않는다).
// 연필을 누르면 빼기·더하기·끌어서 순서 바꾸기·직접 주소 추가. 계정 카드: 사진·이름은 설정에서(사진은 이 PC에만, accountPhoto),
// 이메일은 chrome.identity.getProfileUserInfo(OAuth 없음). 링크는 설정 '사이트 여는 위치'(openIn)를 따른다.
// 바깥을 누르거나 Esc면 닫고, 앱 패널과 계정 카드는 하나만 열린다.
import { get, onChange, update } from './storage.js';
import { el, faviconUrl, normalizeUrl } from './utils.js';

export const GOOGLE_APPS = [
  { id: 'account', name: '계정', url: 'https://myaccount.google.com/' },
  { id: 'notebook', name: 'Notebook', url: 'https://notebooklm.google.com/' },
  { id: 'docs', name: 'Docs', url: 'https://docs.google.com/document/' },
  { id: 'sheets', name: 'Sheets', url: 'https://docs.google.com/spreadsheets/' },
  { id: 'slides', name: 'Slides', url: 'https://docs.google.com/presentation/' },
  { id: 'drive', name: '드라이브', url: 'https://drive.google.com/' },
  { id: 'gmail', name: 'Gmail', url: 'https://mail.google.com/' },
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/' },
  { id: 'maps', name: '지도', url: 'https://maps.google.com/' },
  { id: 'search', name: '검색', url: 'https://www.google.com/' },
  { id: 'calendar', name: 'Calendar', url: 'https://calendar.google.com/' },
  { id: 'news', name: '뉴스', url: 'https://news.google.com/' },
  { id: 'photos', name: '포토', url: 'https://photos.google.com/' },
  { id: 'meet', name: 'Meet', url: 'https://meet.google.com/' },
  { id: 'translate', name: '번역', url: 'https://translate.google.com/' },
  { id: 'keep', name: 'Keep', url: 'https://keep.google.com/' },
];
const DEFAULT_FAVORITES = ['account', 'notebook', 'docs', 'sheets', 'slides', 'drive', 'gmail', 'youtube', 'gemini'];
export const defaultFavorites = () => GOOGLE_APPS.filter((a) => DEFAULT_FAVORITES.includes(a.id));

const ACCOUNT_LINKS = [
  ['Google 계정 관리', 'https://myaccount.google.com/'],
  ['다른 계정 추가', 'https://accounts.google.com/AddSession'],
  ['로그아웃', 'https://accounts.google.com/Logout'],
];
const POLICY_LINKS = [
  ['개인정보처리방침', 'https://policies.google.com/privacy'],
  ['서비스 약관', 'https://policies.google.com/terms'],
];
const MAX_FAVORITES = 30;

const bar = document.querySelector('#google-bar');

// 설정 '사이트 여는 위치'대로 연다.
async function openLink(url) {
  const { openIn } = await get('settings');
  if (openIn === 'new') await chrome.tabs.create({ url });
  else location.assign(url);
}

const favoritesOf = (settings) => (Array.isArray(settings.googleApps) ? settings.googleApps : defaultFavorites());
const saveFavorites = (list) => update('settings', (s) => ({ ...s, googleApps: list.slice(0, MAX_FAVORITES) }));

// ── 펼치기·닫기 ── 앱 패널과 계정 카드 중 하나만 연다.
const popups = new Map(); // 버튼 → 패널
function setOpen(button, open) {
  for (const [b, panel] of popups) {
    const on = open && b === button;
    panel.hidden = !on;
    b.setAttribute('aria-expanded', String(on));
    if (on) {
      panel.classList.remove('scan-in');
      void panel.offsetWidth; // 열 때마다 스캔선 연출을 다시
      panel.classList.add('scan-in');
    }
  }
}
const isOpen = (button) => !popups.get(button).hidden;

// ── 앱 패널 ──

function appTile(app, { editing, favorite, index, onRemove, onAdd }) {
  const icon = el('img', { className: 'gapp-icon', alt: '', src: faviconUrl(app.url), width: 24, height: 24 });
  const label = el('span', { className: 'gapp-name', textContent: app.name });
  if (!editing) {
    const link = el('a', { className: 'gapp', href: app.url, title: app.url }, icon, label);
    link.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // 새 탭으로 열기는 크롬에 맡긴다
      e.preventDefault();
      openLink(app.url);
    });
    return el('li', {}, link);
  }
  const action = favorite
    ? el('button', { type: 'button', className: 'gapp-edit', textContent: '빼기', 'aria-label': `${app.name} 즐겨찾기에서 빼기`, onclick: onRemove })
    : el('button', { type: 'button', className: 'gapp-edit', textContent: '더하기', 'aria-label': `${app.name} 즐겨찾기에 더하기`, onclick: onAdd });
  const item = el('li', { className: favorite ? 'draggable' : '' }, el('div', { className: 'gapp' }, icon, label), action);
  if (favorite) {
    item.draggable = true;
    item.dataset.index = String(index);
  }
  return item;
}

function initApps() {
  const button = bar.querySelector('#gbar-apps');
  const panel = bar.querySelector('#gbar-apps-panel');
  const favList = panel.querySelector('.gapp-favorites');
  const restList = panel.querySelector('.gapp-rest');
  const pencil = panel.querySelector('.gapp-pencil');
  const form = panel.querySelector('.gapp-form');
  const note = panel.querySelector('.gapp-note');
  let editing = false;
  let favorites = [];

  function render() {
    const ids = new Set(favorites.map((a) => a.url));
    const rest = GOOGLE_APPS.filter((a) => !ids.has(a.url));
    favList.replaceChildren(
      ...favorites.map((app, index) =>
        appTile(app, { editing, favorite: true, index, onRemove: () => saveFavorites(favorites.filter((_, i) => i !== index)) }),
      ),
    );
    restList.replaceChildren(...rest.map((app) => appTile(app, { editing, favorite: false, onAdd: () => saveFavorites([...favorites, app]) })));
    panel.classList.toggle('editing', editing);
    pencil.setAttribute('aria-pressed', String(editing));
    pencil.textContent = editing ? '완료' : '편집';
    form.hidden = !editing;
  }

  // 끌어서 순서 바꾸기(편집 중 즐겨찾기만)
  let from = -1;
  favList.addEventListener('dragstart', (e) => {
    const item = e.target.closest?.('li.draggable');
    if (!item) return;
    from = Number(item.dataset.index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-visor-gapp', String(from)); // 링크 놓기(F15)로 넘어가지 않게
  });
  favList.addEventListener('dragover', (e) => {
    if (from < 0) return;
    e.preventDefault();
    e.stopPropagation();
  });
  favList.addEventListener('drop', (e) => {
    if (from < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const to = Number(e.target.closest?.('li.draggable')?.dataset.index ?? favorites.length - 1);
    const list = [...favorites];
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    from = -1;
    saveFavorites(list);
  });
  favList.addEventListener('dragend', () => (from = -1));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = form.elements.name.value.trim();
    const url = normalizeUrl(form.elements.url.value);
    if (!name || !url) {
      note.textContent = '이름과 http·https 주소를 넣어 주세요.';
      note.hidden = false;
      return;
    }
    note.hidden = true;
    form.reset();
    saveFavorites([...favorites, { id: `custom-${crypto.randomUUID()}`, name: name.slice(0, 40), url }]);
  });
  pencil.addEventListener('click', () => {
    editing = !editing;
    note.hidden = true;
    render();
  });
  button.addEventListener('click', () => setOpen(button, !isOpen(button)));
  popups.set(button, panel);

  const take = (settings) => {
    favorites = favoritesOf(settings);
    render();
  };
  onChange('settings', take);
  get('settings').then(take);
}

// ── 계정 카드 ──

function initAccount() {
  const button = bar.querySelector('#gbar-account');
  const panel = bar.querySelector('#gbar-account-panel');
  const avatars = [button.querySelector('.gbar-avatar'), panel.querySelector('.gbar-avatar')];
  const nameNode = panel.querySelector('.gbar-name');
  const emailNode = panel.querySelector('.gbar-email');
  let email = '';

  const linkButton = ([label, url]) => el('a', { href: url, textContent: label, onclick: (e) => (e.preventDefault(), openLink(url)) });
  panel.querySelector('.gbar-links').replaceChildren(...ACCOUNT_LINKS.map(linkButton));
  panel.querySelector('.gbar-policy').replaceChildren(...POLICY_LINKS.map(linkButton));

  async function render() {
    const [{ accountName }, photo] = await Promise.all([get('settings'), get('accountPhoto')]);
    const name = accountName || email.split('@')[0] || '';
    nameNode.textContent = name || '이름 없음';
    emailNode.textContent = email || '크롬에 로그인한 계정이 없거나 이메일을 읽지 못했어요.';
    button.title = [name, email].filter(Boolean).join(' · ') || 'Google 계정';
    button.setAttribute('aria-label', `Google 계정${name ? `: ${name}` : ''}`);
    for (const avatar of avatars) {
      avatar.style.backgroundImage = photo ? `url("${photo}")` : '';
      avatar.textContent = photo ? '' : (name || email || 'G').slice(0, 1).toUpperCase();
    }
  }

  // 크롬에 로그인한 계정의 이메일. 권한 identity·identity.email, OAuth를 쓰지 않는다.
  chrome.identity?.getProfileUserInfo?.({ accountStatus: 'ANY' }, (info) => {
    email = info?.email ?? '';
    render();
  });
  button.addEventListener('click', () => setOpen(button, !isOpen(button)));
  popups.set(button, panel);
  onChange('settings', render);
  onChange('accountPhoto', render);
  render();
}

export function initGoogleBar() {
  if (!bar) return;
  initApps();
  initAccount();
  for (const [link, url] of [
    ['#gbar-gmail', 'https://mail.google.com/'],
    ['#gbar-images', 'https://images.google.com/'],
  ]) {
    bar.querySelector(link).addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      openLink(url);
    });
  }
  // 바깥을 누르거나 Esc면 닫는다.
  document.addEventListener('click', (e) => {
    if ([...popups].some(([b, p]) => !p.hidden && !e.composedPath().some((n) => n === b || n === p))) setOpen(null, false);
  });
  // INBOX(js/inbox-face.js)·카드 넘김의 Esc보다 먼저 받도록 window 캡처로, initInboxFace보다 먼저 건다.
  addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || ![...popups.values()].some((p) => !p.hidden)) return;
      e.preventDefault(); // 카드 넘김·INBOX·다른 Esc 처리보다 먼저 닫기만 한다
      e.stopImmediatePropagation();
      setOpen(null, false);
    },
    true,
  );
}
