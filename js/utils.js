// 여러 화면에서 함께 쓰는 작은 함수들.

// 요소 만들기. 글자는 항상 textContent로 넣어 HTML로 해석되지 않는다.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('aria-')) node.setAttribute(name, value);
    else node[name] = value;
  }
  node.append(...children);
  return node;
}

// 내용(Blob)을 파일로 내려받는다.
export function downloadFile(name, blob) {
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// 현지 시간 기준 YYYY-MM-DD (toISOString은 UTC라 오전 9시 전에 하루가 밀린다)
export function dateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// AI가 '내일', '다음 주 월요일'을 날짜로 바꿀 수 있게 함께 보내는 맥락.
export function dateContext(now = new Date()) {
  const timeZone = 'Asia/Seoul';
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
