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

// 현지 시간 기준 YYYY-MM-DD (toISOString은 UTC라 오전 9시 전에 하루가 밀린다)
export function dateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
