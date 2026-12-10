// 사이트 열기와 안전장치: 즐겨찾기가 아니면 처음 한 번 확인받고, 확인한 도메인은 기억한다.
import { get, update } from './storage.js';
import { showResponse } from './response.js';

// 내장 사이트 목록(이름 → 공식 주소). Workers도 쓰므로 크롬 API가 없는 site-list.js에 두고 여기서 다시 내보낸다.
export { SITES, findSite, isKnownSite } from './site-list.js';

// 검색 주소를 직접 만들지 않고 크롬의 기본 검색엔진을 따른다.
export async function searchWeb(text) {
  try {
    await chrome.search.query({ text, disposition: 'CURRENT_TAB' });
  } catch {
    showResponse('검색을 열지 못했어요. 다시 시도하세요.', { error: true });
  }
}

// www가 붙고 안 붙고는 같은 사이트로 본다. 그 밖의 하위 도메인은 주인이 다를 수 있어 따로 확인한다.
const bare = (host) => host.replace(/^www\./, '');

export async function isTrusted(url) {
  const { trustedSites } = await get('settings');
  const host = bare(new URL(url).hostname);
  return trustedSites.some((h) => bare(h) === host);
}

export function trust(url) {
  const { hostname } = new URL(url);
  return update('settings', (s) => ({ ...s, trustedSites: [...new Set([...s.trustedSites, hostname])] }));
}

// 설정한 위치에 열고, 보여 줄 안내 문구를 돌려준다. url은 normalizeUrl을 거친 http(s) 주소여야 한다.
export async function openSite(name, url) {
  const { openIn } = await get('settings');
  if (openIn === 'new') {
    await chrome.tabs.create({ url });
    return `새 탭에서 열었어요: ${name}`;
  }
  // 사이드 패널에서는 패널이 아니라 보고 있는 탭을 옮긴다.
  if (location.pathname === '/sidepanel.html') await chrome.tabs.update({ url });
  else location.assign(url);
  return `여는 중… ${name}`;
}
