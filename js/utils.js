// 여러 화면에서 함께 쓰는 작은 함수들.

// 요소 만들기. 글자는 항상 textContent로 넣어 HTML로 해석되지 않는다. 버튼에는 공통 빛 효과(.glow)를 붙인다.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  if (tag === 'button') node.classList.add('glow');
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('aria-')) node.setAttribute(name, value);
    else if (name === 'className') node.classList.add(...value.split(/\s+/).filter(Boolean));
    else node[name] = value;
  }
  node.append(...children);
  return node;
}

// 크롬이 기억하는 그 페이지의 아이콘
export function faviconUrl(pageUrl) {
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');
  return url.href;
}

// 내용(Blob)을 파일로 내려받는다.
export function downloadFile(name, blob) {
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ── 날짜 ── PC의 시간대와 상관없이 늘 서울 기준이다. toISOString은 UTC라 오전 9시 전에 하루가 밀리므로 쓰지 않는다.
const timeZone = 'Asia/Seoul';

// 2026-12-07
export const dateKey = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone });

// 07:12
export const timeKey = (d = new Date()) => d.toLocaleTimeString('sv-SE', { timeZone }).slice(0, 5);

// 2026-12-07T07:12:00+09:00
export const seoulIso = (d = new Date()) => `${d.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}+09:00`;

// 서울의 그 날짜·시각을 Date로
export const seoulTime = (date, time = '00:00') => new Date(`${date}T${time}:00+09:00`);

// [연, 월, 일] 숫자
export const dateParts = (d = new Date()) => dateKey(d).split('-').map(Number);

// AI가 '내일', '다음 주 월요일'을 날짜로 바꿀 수 있게 함께 보내는 맥락.
export function dateContext(now = new Date()) {
  const [today, time] = now.toLocaleString('sv-SE', { timeZone }).split(' ');
  const weekday = now.toLocaleDateString('ko-KR', { timeZone, weekday: 'long' });

  // 월요일부터 시작하는 지난주·이번 주·다음 주 달력
  const start = new Date(`${today}T00:00Z`);
  const fromMonday = (start.getUTCDay() + 6) % 7;
  const week = (offset) =>
    Array.from({ length: 7 }, (_, i) => {
      const day = new Date(start);
      day.setUTCDate(start.getUTCDate() - fromMonday + offset + i);
      return `${day.toISOString().slice(0, 10)}(${'월화수목금토일'[i]})`;
    }).join(' ');

  return [
    '## 현재 시점',
    `오늘: ${today} ${weekday}`,
    `현재 시각: ${time.slice(0, 5)}`,
    `시간대: ${timeZone}`,
    `지난주: ${week(-7)}`,
    `이번 주: ${week(0)}`,
    `다음 주: ${week(7)}`,
  ].join('\n');
}

// http(s) 주소만 통과시킨다. 쓸 수 없는 주소면 null.
export function normalizeUrl(input) {
  const text = input.trim();
  if (!text) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  try {
    const url = new URL(hasScheme ? text : `https://${text}`);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    const host = url.hostname;
    if (host !== 'localhost' && !host.includes('.') && !host.startsWith('[')) return null;
    return url.href;
  } catch {
    return null;
  }
}

// 'https://www.bank.com/a' → 'www.bank.com'
export function toHost(input) {
  const url = normalizeUrl(input);
  return url ? new URL(url).hostname : null;
}

// 목록에서 test에 맞는 항목을 원래 자리와 함께 골라낸다. → [{ index, item }]
export const pickOut = (list, test) => list.map((item, index) => ({ index, item })).filter(({ item }) => test(item));

// pickOut으로 골라낸 항목을 원래 자리에 다시 넣은 새 목록
export function putBack(list, removed) {
  const next = [...list];
  for (const { index, item } of removed) next.splice(index, 0, item);
  return next;
}

// 파일로 저장하고 끝날 때까지 기다린다. 취소하거나 실패하면 오류를 던진다. (그냥 내려받을 때는 downloadFile)
export async function saveFile(filename, blob) {
  const url = URL.createObjectURL(blob);
  let check;
  try {
    const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
    await new Promise((resolve, reject) => {
      check = async () => {
        const [file] = await chrome.downloads.search({ id });
        if (file?.state === 'complete') resolve();
        else if (file?.state !== 'in_progress') reject(new Error(`내려받기 실패: ${file?.error ?? '기록 없음'}`));
      };
      chrome.downloads.onChanged.addListener(check);
      check().catch(reject);
    });
  } finally {
    if (check) chrome.downloads.onChanged.removeListener(check);
    URL.revokeObjectURL(url);
  }
}

// 버튼 아래로 펼치는 작은 메뉴·말풍선을 패널(없으면 화면) 안에 맞춘다.
// 아래로 넘치면 버튼 위로(.flip-up), 오른쪽으로 넘치면 오른쪽 끝에 붙이고(.flip-end), 그래도 넓으면 패널 폭으로 줄여 줄바꿈한다.
export function fitPopup(popup, anchor = popup.parentElement) {
  popup.classList.remove('flip-up', 'flip-end');
  popup.style.maxWidth = '';
  const panel = anchor.closest('.panel')?.getBoundingClientRect();
  const view = {
    top: Math.max(panel?.top ?? 0, 0),
    bottom: Math.min(panel?.bottom ?? innerHeight, innerHeight),
    left: Math.max(panel?.left ?? 0, 0),
    right: Math.min(panel?.right ?? innerWidth, innerWidth),
  };
  let box = popup.getBoundingClientRect();
  if (box.bottom > view.bottom) {
    popup.classList.add('flip-up');
    const up = popup.getBoundingClientRect();
    // 위로도 패널을 넘으면, 화면 안에 들어가는 쪽(둘 다 들면 위)으로 둔다
    if (up.top < view.top && (up.top < 0 || box.bottom <= innerHeight)) popup.classList.remove('flip-up');
    box = popup.getBoundingClientRect();
  }
  if (box.width > view.right - view.left) popup.style.maxWidth = `${view.right - view.left}px`;
  box = popup.getBoundingClientRect();
  if (box.right > view.right) popup.classList.add('flip-end');
}
